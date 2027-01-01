#include "nvs_storage.hpp"
#include "nvs_flash.h"

namespace d = reaper::device;
NvsStorage::NvsStorage() {
  // Never use the common example's erase-on-init-error fallback. Preserve evidence.
  if (nvs_flash_init_partition("reaper_nvs") != ESP_OK)
    return;
  ready_ = nvs_open_from_partition("reaper_nvs", "reaper", NVS_READWRITE, &handle_) == ESP_OK;
}
NvsStorage::~NvsStorage() {
  if (ready_)
    nvs_close(handle_);
}
d::ReadStatus NvsStorage::read(std::uint8_t* output, std::size_t capacity,
                               std::size_t& size) noexcept {
  size = 0;
  if (!ready_ || !output)
    return d::ReadStatus::Failed;
  std::size_t stored = 0;
  auto status = nvs_get_blob(handle_, "config", nullptr, &stored);
  if (status == ESP_ERR_NVS_NOT_FOUND)
    return d::ReadStatus::Missing;
  if (status != ESP_OK || stored > capacity || stored > d::kMaxRecord)
    return d::ReadStatus::Failed;
  status = nvs_get_blob(handle_, "config", output, &stored);
  if (status != ESP_OK || stored > capacity)
    return d::ReadStatus::Failed;
  size = stored;
  return d::ReadStatus::Loaded;
}
std::uint32_t NvsStorage::next_boot_counter(std::uint32_t first) noexcept {
  if (!ready_ || !first)
    return 0;
  std::uint32_t counter = 0;
  std::size_t stored = sizeof(counter);
  const auto status = nvs_get_blob(handle_, "boot", &counter, &stored);
  if (status == ESP_ERR_NVS_NOT_FOUND)
    counter = first;
  else if (status != ESP_OK || stored != sizeof(counter) || counter == 0xffffffff)
    return 0;
  else
    ++counter;
  if (nvs_set_blob(handle_, "boot", &counter, sizeof(counter)) != ESP_OK ||
      nvs_commit(handle_) != ESP_OK)
    return 0;
  return counter;
}
d::CommitStatus NvsStorage::commit(const std::uint8_t* data, std::size_t size) noexcept {
  if (!ready_ || !data || size == 0 || size > d::kMaxRecord)
    return d::CommitStatus::NotCommitted;
  if (nvs_set_blob(handle_, "config", data, size) != ESP_OK)
    return d::CommitStatus::Indeterminate;
  if (nvs_commit(handle_) != ESP_OK)
    return d::CommitStatus::Indeterminate;
  return d::CommitStatus::Committed;
}
std::uint64_t NvsStorage::node_id(std::uint64_t chip, std::uint64_t random) noexcept {
  if (!ready_)
    return random;
  std::uint64_t node = 0;
  std::size_t stored = sizeof(node);
  const auto status = nvs_get_blob(handle_, "node", &node, &stored);
  if (status == ESP_OK && stored == sizeof(node) && node && node != ~std::uint64_t{0})
    return node;
  std::size_t settings = 0;
  const bool existing = nvs_get_blob(handle_, "config", nullptr, &settings) == ESP_OK;
  node = existing ? chip : random;
  save_node_id(node);
  return node;
}
bool NvsStorage::save_node_id(std::uint64_t node) noexcept {
  return ready_ && node && node != ~std::uint64_t{0} &&
         nvs_set_blob(handle_, "node", &node, sizeof(node)) == ESP_OK &&
         nvs_commit(handle_) == ESP_OK;
}
bool NvsStorage::erase() noexcept {
  if (ready_)
    nvs_close(handle_);
  ready_ = false;
  nvs_flash_deinit_partition("reaper_nvs");
  return nvs_flash_erase_partition("reaper_nvs") == ESP_OK;
}
bool NvsStorage::wireless_updates() noexcept {
  std::uint8_t on = 0;
  return ready_ && nvs_get_u8(handle_, "wireless", &on) == ESP_OK && on == 1;
}
bool NvsStorage::save_wireless_updates(bool on) noexcept {
  return ready_ && nvs_set_u8(handle_, "wireless", on ? 1 : 0) == ESP_OK &&
         nvs_commit(handle_) == ESP_OK;
}
