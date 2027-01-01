#include "flash_update.hpp"
#include "flash_swap.h"
#include <zephyr/linker/linker-defs.h>
#include <algorithm>
#include <array>
#include <cstring>
namespace {
// Where a new image waits. tools/nrf-package.py refuses a build that reaches this address.
constexpr std::uint32_t kStaging = 0x85000;
constexpr std::uint32_t kApp = PARTITION_ADDRESS(code_partition);
constexpr std::uint32_t kEnd = kApp + PARTITION_SIZE(code_partition);
constexpr std::uint32_t kPage = 4096;
static_assert(kApp < kStaging && kStaging < kEnd && kStaging % kPage == 0);
// The copy needs steady power. This is a nearly empty lithium cell.
constexpr int kLowBatteryMv = 3500;
}  // namespace
FlashUpdate::FlashUpdate(FlashStorage& storage, BoardPower& power)
    : storage_(storage), power_(power), allowed_(storage.wireless_updates()) {
  if (flash_area_open(PARTITION_ID(code_partition), &area_) != 0)
    area_ = nullptr;
}
bool FlashUpdate::low_battery() const {
  const auto battery = power_.read(static_cast<std::uint64_t>(k_uptime_get()));
  return !battery.external && battery.millivolts > 0 && battery.millivolts < kLowBatteryMv;
}
std::uint32_t FlashUpdate::capacity() const {
  return area_ ? std::min(kStaging - kApp, kEnd - kStaging) : 0;
}
const char* FlashUpdate::begin(std::uint32_t size) {
  size_ = 0;
  if (low_battery())
    return "low-battery";
  return area_ && size <= capacity() ? nullptr : "storage";
}
const char* FlashUpdate::write(std::uint32_t offset, const std::uint8_t* data, std::size_t size) {
  const off_t at = static_cast<off_t>(kStaging - kApp + offset);
  // A page is erased when the image reaches it. Blocks never cross one.
  if (offset % kPage == 0 && flash_area_erase(area_, at, kPage) != 0)
    return "storage";
  // Flash takes whole words. Only the last block can end inside one.
  const auto whole = size & ~std::size_t{3};
  if (whole && flash_area_write(area_, at, data, whole) != 0)
    return "storage";
  if (whole != size) {
    std::array<std::uint8_t, 4> last{0xff, 0xff, 0xff, 0xff};
    std::memcpy(last.data(), data + whole, size - whole);
    if (flash_area_write(area_, at + static_cast<off_t>(whole), last.data(), last.size()) != 0)
      return "storage";
  }
  return nullptr;
}
bool FlashUpdate::read(std::uint32_t offset, std::uint8_t* out, std::size_t size) {
  return area_ &&
         flash_area_read(area_, static_cast<off_t>(kStaging - kApp + offset), out, size) == 0;
}
const char* FlashUpdate::accept(std::uint32_t size) {
  // The image must start like firmware for this place: a stack in RAM and a first instruction
  // inside itself.
  std::array<std::uint32_t, 2> vectors{};
  if (!read(0, reinterpret_cast<std::uint8_t*>(vectors.data()), sizeof(vectors)))
    return "storage";
  if (vectors[0] < 0x20000000 || vectors[0] > 0x20040000 || vectors[1] < kApp ||
      vectors[1] >= kApp + size)
    return "not-firmware";
  if (low_battery())
    return "low-battery";
  size_ = size;
  return nullptr;
}
void FlashUpdate::restart() {
  if (size_)
    flash_swap(kApp, kStaging, size_);
}
bool FlashUpdate::allow(bool on) {
  if (!storage_.save_wireless_updates(on))
    return false;
  allowed_ = on;
  return true;
}
