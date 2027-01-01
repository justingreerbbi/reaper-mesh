#pragma once
#include "board_power.hpp"
#include "flash_storage.hpp"
#include "reaper/update.hpp"
#include <zephyr/storage/flash_map.h>
// Wireless updates on the nRF52840 boards (D91). Their bootloader starts one fixed place, so a new
// image waits in the unused upper half of the firmware area until all of it has been checked. Then
// flash_swap.c copies it over the running firmware. Only that last copy, about ten seconds, cannot
// be interrupted safely: a board that loses power during it waits in its bootloader for a cable.
class FlashUpdate final : public reaper::device::UpdatePlatform {
 public:
  FlashUpdate(FlashStorage& storage, BoardPower& power);
  std::uint32_t capacity() const override;
  const char* begin(std::uint32_t size) override;
  const char* write(std::uint32_t offset, const std::uint8_t* data, std::size_t size) override;
  bool read(std::uint32_t offset, std::uint8_t* out, std::size_t size) override;
  const char* accept(std::uint32_t size) override;
  void cancel() override {}
  void restart() override;
  bool allowed() const override { return allowed_; }
  bool allow(bool on) override;

 private:
  bool low_battery() const;
  FlashStorage& storage_;
  BoardPower& power_;
  const flash_area* area_ = nullptr;
  std::uint32_t size_ = 0;
  bool allowed_ = false;
};
