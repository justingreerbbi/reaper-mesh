#pragma once
#include "nvs_storage.hpp"
#include "reaper/update.hpp"
#include "esp_ota_ops.h"
#include "esp_partition.h"
// Wireless updates on the ESP32 boards (D91). The flash holds two firmware slots: a new image goes
// into the one that is not running, and the bootloader starts it only after it has been checked.
class OtaUpdate final : public reaper::device::UpdatePlatform {
 public:
  explicit OtaUpdate(NvsStorage& storage);
  std::uint32_t capacity() const override;
  const char* begin(std::uint32_t size) override;
  const char* write(std::uint32_t offset, const std::uint8_t* data, std::size_t size) override;
  bool read(std::uint32_t offset, std::uint8_t* out, std::size_t size) override;
  const char* accept(std::uint32_t size) override;
  void cancel() override;
  void restart() override;
  bool allowed() const override { return allowed_; }
  bool allow(bool on) override;
  // New firmware starts on trial. It is kept once it has been healthy for a while; if it crashes,
  // hangs or never becomes healthy first, the board goes back to the firmware it had.
  void trial(bool healthy, std::uint64_t now);

 private:
  // Short, because a restart during the trial counts as a failure, and opening a USB port restarts
  // some boards.
  static constexpr std::uint64_t kHealthyMs = 3000, kTrialMs = 90000;
  NvsStorage& storage_;
  const esp_partition_t* next_ = nullptr;
  esp_ota_handle_t handle_ = 0;
  bool open_ = false, allowed_ = false, on_trial_ = false;
  std::uint64_t healthy_since_ = 0;
};
