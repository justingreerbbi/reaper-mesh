#pragma once
#include "reaper/radio.hpp"
namespace reaper::radio {
// First-party, bounded register driver. Same Reaper modem/profile as SX1262.
class Sx1276 {
 public:
  explicit Sx1276(Bus& bus) : bus_(bus) {}
  // PA_BOOST pin: +2 to +17 dBm. Boost is the high-power mode, about 3 dB more at every level, up
  // to +20 dBm. The datasheet limits it to 1% duty cycle, which the airtime budget also enforces.
  static constexpr bool kHasBoost = true;
  static constexpr int dbm(mesh::TxLevel level, bool boost = false) {
    return mesh::tx_level_dbm(level, 2, 17) + (boost ? 3 : 0);
  }
  static_assert(20 <= mesh::kUs915Lab1.max_power_dbm);
  bool configure(std::uint8_t profile, mesh::TxLevel level, bool boost, bool receive,
                 bool transmit);
  void stop();
  Start transmit(const std::uint8_t*, std::size_t, std::uint64_t now);
  Event poll(std::uint64_t now);
  // How long until the airtime budget allows a frame of this size, after others taking `more_us`.
  std::uint32_t wait_ms(std::uint64_t now, std::size_t size, std::uint32_t more_us = 0) {
    return budget_.wait_ms(now, cost(size) + more_us);
  }
  bool healthy() const { return healthy_; }
  bool transmitting() const { return transmitting_; }
  std::uint8_t chip_mode() const { return version_; }
  std::uint8_t command_status() const { return 0; }
  std::uint16_t device_errors() const { return 0; }
  // Times the chip was found without its settings while it should have been receiving.
  std::uint32_t lost() const { return lost_; }

 private:
  Bus& bus_;
  mesh::AirtimeBudget budget_{};
  ChannelCheck channel_{};
  std::uint8_t profile_ = mesh::kDefaultProfile;
  bool healthy_ = false, receive_ = false, allow_tx_ = false, transmitting_ = false;
  std::uint8_t version_ = 0;
  std::uint64_t deadline_ = 0;
  mesh::TxLevel level_ = mesh::TxLevel::Low;
  bool boost_ = false;
  // When a frame was last heard and sent, and when the chip is next checked. Timing starts with the
  // first poll after configure.
  bool timed_ = false;
  std::uint64_t heard_ = 0, sent_ = 0, check_at_ = 0;
  std::uint32_t lost_ = 0;
  bool start();
  bool setup();
  bool settled(std::uint8_t mode);
  void refresh(std::uint64_t now);
  bool read(std::uint8_t reg, std::uint8_t& value);
  bool write(std::uint8_t reg, std::uint8_t value);
  bool transfer(std::uint8_t reg, const std::uint8_t*, std::uint8_t*, std::size_t);
  bool listen();
  mesh::Signal signal();
  bool channel_busy(std::uint64_t now);
  std::uint32_t cost(std::size_t size) const {
    return mesh::airtime_us(size, mesh::radio_profile(profile_)) + 1000;
  }
};
}  // namespace reaper::radio
