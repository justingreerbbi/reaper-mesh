#include "radio_bus.hpp"
#include "driver/gpio.h"
#include "esp_attr.h"
#include "esp_rom_sys.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include <cstring>
// The SX1262 is wired as on the V3 (SPI 9/10/11, NSS 8, reset 12, BUSY 13, DIO1 14; TCXO on DIO3 at
// 1.8 V). Between it and the antenna sits a front-end module: a GC1109 up to hardware 4.2, a
// KCT8103L on 4.3. Heltec's own pin table and library (D64):
// - GPIO7 switches the module's supply (VFEM_Ctrl), and must come up before its control inputs.
// - GPIO2 is the module's enable (CSD) on both versions.
// - GPIO46 (GC1109) selects the amplifier for transmit, and Heltec's library leaves it high.
// - GPIO5 (KCT8103L) is that module's transmit select. High while receiving bypasses its
//   low-noise amplifier, so it is high only while the SX1262 transmits (D66).
// - On the other version each of those two is a free header pin.
// - The SX1262's DIO2 switches the module between receive and transmit, as it switches the V3's
//   RF switch.
// The module is powered while the radio runs: reset() powers it before releasing the SX1262 from
// reset, and off(), which the driver calls whenever it stops the radio, powers it down.
namespace {
constexpr gpio_num_t kSupply = GPIO_NUM_7;
constexpr gpio_num_t kControls[] = {GPIO_NUM_2, GPIO_NUM_46};
constexpr gpio_num_t kTransmitSelect = GPIO_NUM_5;

// Given when the chip has something to report, for the task that shares the radio (D75).
StaticSemaphore_t signal_memory;
SemaphoreHandle_t signalled = nullptr;
void IRAM_ATTR on_signal(void*) {
  BaseType_t woken = pdFALSE;
  xSemaphoreGiveFromISR(signalled, &woken);
  portYIELD_FROM_ISR(woken);
}

void front_end_on() {
  gpio_set_level(kSupply, 1);
  vTaskDelay(pdMS_TO_TICKS(2));
  for (const auto pin : kControls)
    gpio_set_level(pin, 1);
  vTaskDelay(pdMS_TO_TICKS(2));
}

void front_end_off() {
  gpio_set_level(kTransmitSelect, 0);
  for (const auto pin : kControls)
    gpio_set_level(pin, 0);
  gpio_set_level(kSupply, 0);
}
}  // namespace

bool RadioBus::begin() {
  off();
  if (gpio_set_direction(GPIO_NUM_12, GPIO_MODE_OUTPUT) != ESP_OK ||
      gpio_set_direction(GPIO_NUM_13, GPIO_MODE_INPUT) != ESP_OK ||
      gpio_set_direction(GPIO_NUM_14, GPIO_MODE_INPUT) != ESP_OK ||
      gpio_set_direction(kSupply, GPIO_MODE_OUTPUT) != ESP_OK ||
      gpio_set_direction(kTransmitSelect, GPIO_MODE_OUTPUT) != ESP_OK)
    return false;
  for (const auto pin : kControls)
    if (gpio_set_direction(pin, GPIO_MODE_OUTPUT) != ESP_OK)
      return false;
  if (!signalled)
    signalled = xSemaphoreCreateBinaryStatic(&signal_memory);
  const auto service = gpio_install_isr_service(0);
  if ((service != ESP_OK && service != ESP_ERR_INVALID_STATE) ||
      gpio_set_intr_type(GPIO_NUM_14, GPIO_INTR_POSEDGE) != ESP_OK ||
      gpio_isr_handler_add(GPIO_NUM_14, on_signal, nullptr) != ESP_OK)
    return false;
  spi_bus_config_t bus{};
  bus.mosi_io_num = 10;
  bus.miso_io_num = 11;
  bus.sclk_io_num = 9;
  bus.quadwp_io_num = bus.quadhd_io_num = -1;
  bus.max_transfer_sz = tx_.size();
  if (spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO) != ESP_OK)
    return false;
  spi_device_interface_config_t device{};
  device.clock_speed_hz = 4000000;
  device.mode = 0;
  device.spics_io_num = 8;
  device.queue_size = 1;
  if (spi_bus_add_device(SPI2_HOST, &device, &device_) != ESP_OK)
    return false;
  std::size_t maximum = 0;
  // Non-DMA ESP32-S3 transactions are limited to 64 bytes, below a fragment.
  return spi_bus_get_max_transaction_len(SPI2_HOST, &maximum) == ESP_OK && maximum >= tx_.size();
}
bool RadioBus::ready(std::uint32_t timeout_ms) {
  if (!device_ || failed_)
    return false;
  const auto start = esp_timer_get_time();
  const auto deadline = start + std::int64_t(timeout_ms) * 1000;
  while (gpio_get_level(GPIO_NUM_13)) {
    // The chip is usually ready well within the 10 ms that giving up the processor costs.
    if (esp_timer_get_time() - start < 2000) {
      esp_rom_delay_us(10);
      continue;
    }
    if (esp_timer_get_time() >= deadline) {
      failed_ = true;
      off();
      return false;
    }
    vTaskDelay(1);
  }
  return true;
}
bool RadioBus::transfer(const std::uint8_t* tx, std::uint8_t* rx, std::size_t size) {
  if (!device_ || failed_ || !tx || !rx || !size || size > tx_.size())
    return false;
  last_command_ = tx[0];
  std::memcpy(tx_.data(), tx, size);
  rx_.fill(0);
  transaction_ = {};
  transaction_.length = size * 8;
  transaction_.tx_buffer = tx_.data();
  transaction_.rx_buffer = rx_.data();
  if (spi_device_queue_trans(device_, &transaction_, pdMS_TO_TICKS(20)) != ESP_OK) {
    failed_ = true;
    off();
    return false;
  }
  pending_ = true;
  if (!finish()) {
    failed_ = true;
    off();
    return false;
  }
  std::memcpy(rx, rx_.data(), size);
  return true;
}
// Collects the queued transaction. After a timeout the SPI driver still owns its memory.
bool RadioBus::finish() {
  spi_transaction_t* completed = nullptr;
  const auto result = spi_device_get_trans_result(device_, &completed, pdMS_TO_TICKS(20));
  if (result != ESP_ERR_TIMEOUT)
    pending_ = false;
  return result == ESP_OK && completed == &transaction_;
}
// Starts again after a failure, once a transaction that came back late has been collected.
bool RadioBus::reset() {
  if (!device_)
    return false;
  if (pending_)
    finish();
  failed_ = pending_;
  if (failed_)
    return false;
  gpio_set_level(GPIO_NUM_12, 0);
  front_end_on();
  vTaskDelay(pdMS_TO_TICKS(10));
  gpio_set_level(GPIO_NUM_12, 1);
  vTaskDelay(pdMS_TO_TICKS(20));
  return ready(20);
}
// Holds the radio in reset and powers the front-end module down.
void RadioBus::off() {
  gpio_set_level(GPIO_NUM_12, 0);
  front_end_off();
}
void RadioBus::pause(std::uint32_t ms) {
  vTaskDelay(pdMS_TO_TICKS(ms) ? pdMS_TO_TICKS(ms) : 1);
}
void RadioBus::wait(std::uint32_t ms) {
  xSemaphoreTake(signalled, pdMS_TO_TICKS(ms) + 1);
}
void RadioBus::wake() {
  xSemaphoreGive(signalled);
}
void RadioBus::transmitting(bool on) {
  gpio_set_level(kTransmitSelect, on ? 1 : 0);
}
