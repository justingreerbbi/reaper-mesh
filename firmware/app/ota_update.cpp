#include "ota_update.hpp"
#include "esp_system.h"

OtaUpdate::OtaUpdate(NvsStorage& storage)
    : storage_(storage), next_(esp_ota_get_next_update_partition(nullptr)) {
  allowed_ = storage_.wireless_updates();
  esp_ota_img_states_t state{};
  const auto* running = esp_ota_get_running_partition();
  on_trial_ = running && esp_ota_get_state_partition(running, &state) == ESP_OK &&
              state == ESP_OTA_IMG_PENDING_VERIFY;
}
std::uint32_t OtaUpdate::capacity() const {
  return next_ ? next_->size : 0;
}
const char* OtaUpdate::begin(std::uint32_t) {
  // The slot not running still holds the way back until this firmware has proved itself.
  if (on_trial_)
    return "busy";
  // Erases each flash sector as the image reaches it, so the radio is never held up for long.
  open_ = next_ && esp_ota_begin(next_, OTA_WITH_SEQUENTIAL_WRITES, &handle_) == ESP_OK;
  return open_ ? nullptr : "storage";
}
const char* OtaUpdate::write(std::uint32_t, const std::uint8_t* data, std::size_t size) {
  return open_ && esp_ota_write(handle_, data, size) == ESP_OK ? nullptr : "storage";
}
bool OtaUpdate::read(std::uint32_t offset, std::uint8_t* out, std::size_t size) {
  return next_ && esp_partition_read(next_, offset, out, size) == ESP_OK;
}
const char* OtaUpdate::accept(std::uint32_t) {
  if (!open_)
    return "storage";
  open_ = false;
  // ESP-IDF checks the image's own hash and that it is for this chip.
  if (esp_ota_end(handle_) != ESP_OK)
    return "damaged";
  return esp_ota_set_boot_partition(next_) == ESP_OK ? nullptr : "storage";
}
void OtaUpdate::cancel() {
  if (open_)
    esp_ota_abort(handle_);
  open_ = false;
}
void OtaUpdate::restart() {
  esp_restart();
}
bool OtaUpdate::allow(bool on) {
  if (!storage_.save_wireless_updates(on))
    return false;
  allowed_ = on;
  return true;
}
void OtaUpdate::trial(bool healthy, std::uint64_t now) {
  if (!on_trial_)
    return;
  if (!healthy)
    healthy_since_ = 0;
  else if (!healthy_since_)
    healthy_since_ = now ? now : 1;
  if (healthy_since_ && now - healthy_since_ >= kHealthyMs) {
    if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK)
      on_trial_ = false;
  } else if (now >= kTrialMs) {
    // Returns only if there is nothing to go back to.
    esp_ota_mark_app_invalid_rollback_and_reboot();
    on_trial_ = false;
  }
}
