#pragma once
#include <cstddef>
#include <cstdint>
// Just enough of ESP-IDF to run the boards' real radio_bus.cpp on a computer.
enum gpio_num_t {
  GPIO_NUM_2 = 2,
  GPIO_NUM_5 = 5,
  GPIO_NUM_7 = 7,
  GPIO_NUM_12 = 12,
  GPIO_NUM_13 = 13,
  GPIO_NUM_14 = 14,
  GPIO_NUM_23 = 23,
  GPIO_NUM_26 = 26,
  GPIO_NUM_33 = 33,
  GPIO_NUM_46 = 46
};
using esp_err_t = int;
inline constexpr int ESP_OK = 0, ESP_ERR_INVALID_STATE = 0x103, ESP_ERR_TIMEOUT = 0x107;
inline constexpr int GPIO_MODE_OUTPUT = 1, GPIO_MODE_INPUT = 2, GPIO_INTR_POSEDGE = 1;
inline constexpr int SPI2_HOST = 1, SPI_DMA_CH_AUTO = 3;
using spi_device_handle_t = void*;
struct spi_transaction_t {
  std::size_t length = 0;
  const void* tx_buffer = nullptr;
  void* rx_buffer = nullptr;
};
struct spi_bus_config_t {
  int mosi_io_num = 0, miso_io_num = 0, sclk_io_num = 0, quadwp_io_num = 0, quadhd_io_num = 0;
  std::size_t max_transfer_sz = 0;
};
struct spi_device_interface_config_t {
  int clock_speed_hz = 0, mode = 0, spics_io_num = 0, queue_size = 0;
};
namespace fake {
inline bool late = false, refuse = false, broken = false, busy = false;
inline int level[64]{};
inline std::int64_t time_us = 0;
inline unsigned queued = 0;
inline spi_transaction_t* in_flight = nullptr;  // Owned by the SPI driver until collected.
}  // namespace fake
inline int gpio_set_level(gpio_num_t pin, int value) {
  fake::level[pin] = value;
  return ESP_OK;
}
inline int gpio_get_level(gpio_num_t) {
  return fake::busy;
}
inline int gpio_set_direction(gpio_num_t, int) {
  return ESP_OK;
}
inline int gpio_install_isr_service(int) {
  return ESP_OK;
}
inline int gpio_set_intr_type(gpio_num_t, int) {
  return ESP_OK;
}
inline int gpio_isr_handler_add(gpio_num_t, void (*)(void*), void*) {
  return ESP_OK;
}
inline int spi_bus_initialize(int, const spi_bus_config_t*, int) {
  return ESP_OK;
}
inline int spi_bus_add_device(int, const spi_device_interface_config_t*, void** device) {
  *device = &fake::queued;
  return ESP_OK;
}
inline int spi_bus_get_max_transaction_len(int, std::size_t* size) {
  *size = 4092;
  return ESP_OK;
}
inline int spi_device_queue_trans(void*, spi_transaction_t* transaction, int) {
  if (fake::refuse || fake::in_flight)
    return ESP_ERR_TIMEOUT;
  ++fake::queued;
  fake::in_flight = transaction;
  return ESP_OK;
}
inline int spi_device_get_trans_result(void*, spi_transaction_t** transaction, int) {
  if (fake::late || !fake::in_flight)
    return ESP_ERR_TIMEOUT;
  *transaction = fake::in_flight;
  fake::in_flight = nullptr;
  return fake::broken ? ESP_ERR_INVALID_STATE : ESP_OK;
}
inline std::int64_t esp_timer_get_time() {
  return fake::time_us;
}
inline void esp_rom_delay_us(int us) {
  fake::time_us += us;
}
inline void vTaskDelay(int ticks) {
  fake::time_us += std::int64_t(ticks) * 1000;
}
#define pdMS_TO_TICKS(value) (value)
#define IRAM_ATTR
using BaseType_t = int;
using SemaphoreHandle_t = void*;
struct StaticSemaphore_t {};
inline constexpr int pdFALSE = 0;
inline void* xSemaphoreCreateBinaryStatic(StaticSemaphore_t* memory) {
  return memory;
}
inline void xSemaphoreGiveFromISR(void*, int*) {}
inline void xSemaphoreGive(void*) {}
inline void xSemaphoreTake(void*, int) {}
#define portYIELD_FROM_ISR(woken) (void)(woken)
