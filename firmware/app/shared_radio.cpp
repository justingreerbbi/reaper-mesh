#include "shared_radio.hpp"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
bool SharedRadio::begin() {
  struct Work {
    SharedRadio& radio;
    static void loop(void* context) {
      auto& radio = static_cast<Work*>(context)->radio;
      for (;;)
        radio.bus_.wait(radio.run(static_cast<std::uint64_t>(esp_timer_get_time() / 1000)));
    }
  };
  static Work work{*this};
  // Above the main loop, and on the other core from it and Bluetooth.
  return xTaskCreatePinnedToCore(Work::loop, "radio", 6144, &work, 6, nullptr, 1) == pdPASS;
}
