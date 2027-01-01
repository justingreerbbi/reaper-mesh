#include "reaper/session.hpp"
#include "nvs_storage.hpp"
#include "key_partition.hpp"
#include "ota_update.hpp"
#include "status_display.hpp"
#include "board_input.hpp"
#include "board_led.hpp"
#include "board_power.hpp"
#include "device_ui.hpp"
#include "ble_link.hpp"
#include "reaper/host_links.hpp"
#include "reaper/version.hpp"
#include "mesh_service.hpp"
#ifdef REAPER_TBEAM_V12
#include "tbeam_profile.hpp"
#else
#include "board_profile.hpp"
#endif
#ifdef REAPER_USB_SERIAL_JTAG
#include "driver/usb_serial_jtag.h"
#else
#include "driver/uart.h"
#endif
#include "driver/gpio.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "bootloader_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "esp_system.h"
#include "esp_task_wdt.h"
#include <cstdio>
#include <cstring>
#include <new>

namespace p = reaper::protocol;
namespace d = reaper::device;
namespace {
// The agent's USB link is UART0 behind the board's USB serial bridge, or, on a board whose USB port
// is the chip's own USB Serial/JTAG (REAPER_USB_SERIAL_JTAG), that. The bytes are the same.
#ifndef REAPER_USB_SERIAL_JTAG
constexpr auto kUart = UART_NUM_0;
#ifdef REAPER_TBEAM_V12
constexpr int kTx = 1, kRx = 3;
#else
constexpr int kTx = 43, kRx = 44;
#endif
#endif
static BleLink ble;
bool write_link(d::HostLink link, const std::uint8_t* data, std::size_t size, void*) {
  if (link == d::HostLink::Ble)
    return ble.write(data, size);
#ifdef REAPER_USB_SERIAL_JTAG
  // Queues the frame for the computer. A short bound, so a closed port can't stall the radio loop.
  return usb_serial_jtag_write_bytes(data, size, pdMS_TO_TICKS(50)) == static_cast<int>(size);
#else
  return uart_write_bytes(kUart, data, size) == static_cast<int>(size) &&
         uart_wait_tx_done(kUart, pdMS_TO_TICKS(500)) == ESP_OK;
#endif
}
const char* radio_state(const d::RadioInfo& info) {
  auto is = [&](const char* state) {
    return info.state.length == std::strlen(state) &&
           !std::memcmp(info.state.bytes.data(), state, info.state.length);
  };
  return is("receiving") ? "RX" : is("transmitting") ? "TX" : is("fault") ? "FAULT" : "OFF";
}
const char* mode_name(d::RadioMode mode) {
  return mode == d::RadioMode::Mesh ? "MESH" : mode == d::RadioMode::Receive ? "RECV" : "OFF";
}
template <std::size_t N>
void copy_text(const d::Text<N>& value, char (&out)[N + 1]) {
  std::memcpy(out, value.bytes.data(), value.length);
  out[value.length] = 0;
}
void halt() {
  for (;;)
    vTaskDelay(pdMS_TO_TICKS(1000));
}
}  // namespace

// The firmware's own task. Bluetooth reserves early memory on the classic ESP32, so the startup
// task cannot get a stack this large: the rest of the heap only becomes usable after it exists.
static void run(void*) {
  // Hold the board radio in reset until its adapter initializes.
#ifdef REAPER_TBEAM_V12
  constexpr auto reset_pin = GPIO_NUM_23;
#else
  constexpr auto reset_pin = GPIO_NUM_12;
#endif
  gpio_set_level(reset_pin, 0);
  if (gpio_set_direction(reset_pin, GPIO_MODE_OUTPUT) != ESP_OK)
    halt();
#ifdef REAPER_USB_SERIAL_JTAG
  usb_serial_jtag_driver_config_t usb = USB_SERIAL_JTAG_DRIVER_CONFIG_DEFAULT();
  usb.rx_buffer_size = 4096;
  usb.tx_buffer_size = 4096;
  if (usb_serial_jtag_driver_install(&usb) != ESP_OK)
    halt();
  const std::uint8_t delimiter = 0;
  usb_serial_jtag_write_bytes(&delimiter, 1, 0);  // Align after ROM startup output.
#else
  uart_config_t uart{};
  uart.baud_rate = 115200;
  uart.data_bits = UART_DATA_8_BITS;
  uart.parity = UART_PARITY_DISABLE;
  uart.stop_bits = UART_STOP_BITS_1;
  uart.flow_ctrl = UART_HW_FLOWCTRL_DISABLE;
  uart.source_clk = UART_SCLK_DEFAULT;
  QueueHandle_t events = nullptr;
  if (uart_param_config(kUart, &uart) != ESP_OK ||
      uart_set_pin(kUart, kTx, kRx, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE) != ESP_OK ||
      uart_driver_install(kUart, 4096, 4096, 16, &events, 0) != ESP_OK)
    halt();
  const std::uint8_t delimiter = 0;
  uart_write_bytes(kUart, &delimiter, 1);  // Align after unavoidable ROM startup output.
#endif

  // Use the non-RF entropy source before ADC/radio use. No radio is initialized.
  std::array<std::uint8_t, 16> random{};
  reaper::crypto::Key nonce_seed{};
  // Two spare node IDs: one for a new board, one in case its owner asks for a new ID later, when
  // the radio-independent entropy source is no longer available.
  std::array<std::uint64_t, 2> spare_ids{};
  bootloader_random_enable();
  esp_fill_random(random.data(), random.size());
  esp_fill_random(nonce_seed.data(), nonce_seed.size());
  esp_fill_random(spare_ids.data(), sizeof(spare_ids));
  bootloader_random_disable();
  char boot_string[33]{};
  for (std::size_t i = 0; i < random.size(); ++i)
    std::snprintf(boot_string + 2 * i, 3, "%02x", random[i]);
  std::array<std::uint8_t, 6> mac{};
  if (esp_efuse_mac_get_default(mac.data()) != ESP_OK)
    halt();
  std::uint64_t chip = 0;
  for (auto byte : mac)
    chip = (chip << 8) | byte;
  static NvsStorage storage;
  const auto node = storage.node_id(chip, spare_ids[0]);
  // Every board names itself node- and 16 hex digits, whatever its make.
  char device_string[32]{};
  std::snprintf(device_string, sizeof(device_string), "node-%016llx",
                static_cast<unsigned long long>(node));
  d::Text<64> boot{}, device{};
  boot.assign(reinterpret_cast<const std::uint8_t*>(boot_string), 32);
  std::size_t device_length = 0;
  while (device_string[device_length])
    ++device_length;
  device.assign(reinterpret_cast<const std::uint8_t*>(device_string), device_length);
  // Taken once from the heap, not static: the classic ESP32 has far more memory for the heap than
  // it allows for static data, and that part is full.
  auto* const configuration = new (std::nothrow) d::Configuration(storage, boot);
  if (!configuration)
    halt();
  auto& authority = *configuration;
  // Starts well below the maximum, and differs after storage is erased.
  std::uint32_t first_boot = 1;
  for (unsigned i = 0; i < 4; ++i)
    first_boot |= std::uint32_t(random[i]) << (i * 8);
  const auto boot_counter = storage.next_boot_counter(first_boot & 0x7fffffff);
  static d::MessageQueue messages(d::boot_identity(boot_counter));
  static d::Inbox inbox;
  static d::RadioInfo radio_info;
  static StatusDisplay display;
  display.begin();
  static BoardInput buttons;
  buttons.begin();
  static BoardLed status_led;
  status_led.begin();
  static reaper::ui::Indicator indicator;
  bool led_enabled = false;
  static BoardPower power;
  const auto reset_reason = static_cast<unsigned>(esp_reset_reason());
  static reaper::ui::ButtonGestures gestures;
  static reaper::ui::Screen screen;
  static reaper::ui::Frame frame;
  screen.start(static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
  static KeyPartition key_partition;
  static d::Network network(key_partition);
  // A missing or unreadable key area leaves the radio with no network, which keeps it silent.
  const bool keys_ok = key_partition.begin();
  if (keys_ok)
    network.begin();
  static MeshService mesh(messages, inbox, radio_info, network, device, boot_counter, nonce_seed,
                          node,
                          reaper::board::kUsBandOwnerConfirmed && reaper::board::kAntennaVerified);
  static d::ResetRequest resets;
  // From the heap, as above.
  auto* const ota = new (std::nothrow) OtaUpdate(storage);
  auto* const updater = ota ? new (std::nothrow) d::Updater(*ota) : nullptr;
  if (!updater)
    halt();
  static d::Session session(authority, device, boot, &messages, &radio_info, &inbox,
                            &mesh.discovery(), &ble, &network, &mesh.link_test(), &mesh.addresses(),
                            &resets, updater);
  static d::HostLinks links(session, write_link, nullptr);
  mesh.begin();
  ble.begin();
  std::int64_t next_display = 0;
  std::uint64_t next_battery = 0;
  // If this loop stops for 30 seconds, the board restarts, as the nRF52 boards do. A radio left
  // somewhere on its own has nobody to press the button.
  esp_task_wdt_config_t watchdog{};
  watchdog.timeout_ms = 30000;
  watchdog.trigger_panic = true;
  if (esp_task_wdt_reconfigure(&watchdog) != ESP_OK)
    esp_task_wdt_init(&watchdog);
  esp_task_wdt_add(nullptr);
  std::array<std::uint8_t, 256> input{};
  for (;;) {
    esp_task_wdt_reset();
    session.tick(static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
    updater->tick(static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
    if (updater->due(static_cast<std::uint64_t>(esp_timer_get_time() / 1000)))
      updater->restart();
    if (resets.due(static_cast<std::uint64_t>(esp_timer_get_time() / 1000))) {
      if (resets.action == d::ResetRequest::Action::NewId) {
        storage.save_node_id(spare_ids[1]);
      } else {
        network.erase();
        ble.forget(static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
        storage.erase();
      }
      esp_restart();
    }
#ifdef REAPER_USB_SERIAL_JTAG
    // Waits up to 10 ms for input, as the UART's event queue does. USB has flow control, so
    // nothing overflows here.
    for (int size = usb_serial_jtag_read_bytes(input.data(), input.size(), pdMS_TO_TICKS(10));
         size > 0; size = usb_serial_jtag_read_bytes(input.data(), input.size(), 0))
      links.feed(d::HostLink::Usb, input.data(), static_cast<std::size_t>(size),
                 static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
#else
    uart_event_t event{};
    if (xQueueReceive(events, &event, pdMS_TO_TICKS(10))) {
      if (event.type == UART_DATA) {
        for (;;) {
          const int size = uart_read_bytes(kUart, input.data(), input.size(), 0);
          if (size <= 0)
            break;
          links.feed(d::HostLink::Usb, input.data(), static_cast<std::size_t>(size),
                     static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
        }
      } else if (event.type == UART_FIFO_OVF || event.type == UART_BUFFER_FULL ||
                 event.type == UART_PARITY_ERR || event.type == UART_FRAME_ERR) {
        uart_flush_input(kUart);
        xQueueReset(events);
        links.closed(d::HostLink::Usb);
      }
    }
#endif
    links.tick(static_cast<std::uint64_t>(esp_timer_get_time() / 1000));
    ble.tick(static_cast<std::uint64_t>(esp_timer_get_time() / 1000), links);
    d::Snapshot current{};
    const bool storage_ok = authority.snapshot(current);
    const auto mesh_now = static_cast<std::uint64_t>(esp_timer_get_time() / 1000);
    // A repeater tells those who ask how its battery is, with the screen off too.
    if (radio_info.repeater && mesh_now >= next_battery) {
      next_battery = mesh_now + 60000;
      const auto battery = power.read(mesh_now);
      radio_info.health.percent = battery.percent;
      radio_info.health.millivolts = battery.millivolts;
    }
    mesh.tick(storage_ok ? &current : nullptr, mesh_now, links.attached(mesh_now));
    // What someone needs to reach this board again: its settings, its radio and its Bluetooth.
    ota->trial(storage_ok && keys_ok && radio_info.probe && ble.working(), mesh_now);
    if (mesh.restart_due(mesh_now, links.attached(mesh_now)))
      esp_restart();
    radio_info.heap_free = esp_get_free_heap_size();
    radio_info.stack_free = uxTaskGetStackHighWaterMark(nullptr);  // ESP-IDF reports bytes.
    const auto now = esp_timer_get_time();
    const auto now_ms = static_cast<std::uint64_t>(now / 1000);
    const auto press = gestures.sample(buttons.main_pressed(), now_ms);
    switch (press) {
      case reaper::ui::Press::Single:
        screen.input(reaper::ui::Input::Toggle, now_ms);
        break;
      case reaper::ui::Press::Double:
        screen.input(reaper::ui::Input::NextPage, now_ms);
        break;
      case reaper::ui::Press::Long:
        screen.input(reaper::ui::Input::Home, now_ms);
        break;
      case reaper::ui::Press::PairHold:
        ble.hold(now_ms);
        updater->approve(now_ms);
        break;
      case reaper::ui::Press::ForgetHold:
        ble.forget(now_ms);
        break;
      case reaper::ui::Press::None:
        break;
    }
    const bool next_page = buttons.take_next_page(now_ms);
    if (next_page)
      screen.input(reaper::ui::Input::NextPage, now_ms);
    if (storage_ok) {
      screen.settings(current.settings.screen.timeout * 1000ull,
                      d::effective(current.settings).screen.wake);
      led_enabled = current.settings.led;
    }
    screen.inbox(inbox.latest(), now_ms);
    reaper::ui::Indicator::Input led_input;
    led_input.enabled = led_enabled;
    led_input.activity = static_cast<std::uint32_t>(radio_info.transmitted + radio_info.received);
    led_input.latest = inbox.latest();
    led_input.seen = press != reaper::ui::Press::None || next_page || links.attached(now_ms);
    status_led.set(indicator.update(led_input, now_ms));
    const auto ble_status = ble.status(now_ms);
    if (ble_status.notice != reaper::ui::BleNotice::None)
      screen.attention(now_ms);
    screen.tick(now_ms);
    if (now >= next_display) {
      // At most ten frames a second; show() skips frames that did not change.
      next_display = now + 100000;
      display.power(screen.on());
      if (screen.on()) {
        d::Snapshot snapshot{};
        const bool healthy = authority.snapshot(snapshot);
        static char label[65];
        static char peer_names[5][65];
        copy_text(snapshot.settings.label, label);
        reaper::ui::Status status;
        status.name = label;
        status.node = device_string;
        status.version = d::kDisplayVersion;
        status.radio = radio_state(radio_info);
        status.repeater = radio_info.repeater;
        status.forwarded = radio_info.health.forwarded;
        const auto battery = power.read(now_ms);
        status.battery = battery.percent;
        status.battery_mv = battery.millivolts;
        status.reset_reason = reset_reason;
        status.external = battery.external;
        status.rx = radio_info.received;
        status.tx = radio_info.transmitted;
        const auto& discovery = mesh.discovery();
        status.nodes = static_cast<std::uint32_t>(discovery.count());
        for (std::size_t i = 0; i < status.rows.size(); ++i) {
          const auto* peer = discovery.peer(i);
          if (!peer)
            break;
          if (peer->name.length)
            copy_text(peer->name, peer_names[i]);
          else
            std::snprintf(peer_names[i], sizeof(peer_names[i]), "node-%016llx",
                          static_cast<unsigned long long>(peer->key.origin));
          status.rows[i].name = peer_names[i];
          status.rows[i].age_s =
              static_cast<std::uint32_t>(now_ms > peer->seen ? (now_ms - peer->seen) / 1000 : 0);
          status.rows[i].position = peer->position.source != 0;
          status.row_count = i + 1;
        }
        status.ble = ble_status;
        status.usb = !healthy                                ? "USB BLOCKED"
                     : links.ready(d::HostLink::Usb, now_ms) ? "USB READY"
                     : links.ready(d::HostLink::Ble, now_ms) ? "BLE READY"
                                                             : "USB IDLE";
        status.storage_ok = healthy;
        status.revision = snapshot.revision;
        const auto working = d::effective(snapshot.settings).radio;
        status.mode = mode_name(working.mode);
        status.power_dbm = MeshService::Driver::dbm(working.level, working.boost);
        status.heap = radio_info.heap_free;
        status.stack = radio_info.stack_free;
        const auto faults = mesh.radio_faults();
        status.radio_stopped = faults.stopped;
        status.radio_lost = faults.lost;
        status.radio_command = faults.command;
        status.uptime_s = now_ms / 1000;
#ifdef REAPER_DISPLAY_64X32
        reaper::ui::render_compact(screen, status, frame);
#else
        reaper::ui::render(screen, status, frame);
#endif
        display.show(frame);
      }
    }
    vTaskDelay(1);  // Yield even under continuous malformed input; keep the idle watchdog healthy.
  }
}

extern "C" void app_main() {
  constexpr std::uint32_t kStackBytes = 24576;
  if (xTaskCreatePinnedToCore(run, "reaper", kStackBytes, nullptr, uxTaskPriorityGet(nullptr),
                              nullptr, xPortGetCoreID()) != pdPASS)
    halt();
}
