#pragma once
#include "reaper/regional.hpp"
#include <array>
#include <cstddef>
#include <cstdint>
// The highest SX1262 setting. A board with a front-end amplifier after the chip sets it lower in
// its build, where the amplifier stops gaining (D67); other boards use the chip's +22 dBm.
#ifndef REAPER_SX1262_MAX_DBM
#define REAPER_SX1262_MAX_DBM 22
#endif
namespace reaper::radio {
// Each operation must return within its bound, or permanently fail until reset.
struct Bus {
  virtual ~Bus() = default;
  virtual bool ready(std::uint32_t timeout_ms) = 0;
  virtual bool transfer(const std::uint8_t* tx, std::uint8_t* rx, std::size_t size) = 0;
  virtual bool reset() = 0;
  virtual void off() = 0;
  // Called just before the chip transmits, and again once it has stopped. For a board with an
  // amplifier whose direction the radio chip does not switch by itself.
  virtual void transmitting(bool) {}
  // Yields for about this long while the chip checks the channel.
  virtual void pause(std::uint32_t ms) = 0;
};
enum class Start { Started, Wait, Rejected, Fault };
struct Event {
  bool received = false, tx_done = false, tx_success = false;
  std::size_t size = 0;
  mesh::Signal signal{};  // Of a received frame.
  std::array<std::uint8_t, mesh::kMaxPacketBytes> bytes{};
};
// When a driver may send, from what its receiver has noticed (D66). A chip in continuous receive
// flags a preamble and then a header, so a frame that is still arriving is not cut off. Right
// before sending, the driver also runs the chip's channel activity detection, which finds frames
// whose start this radio missed. This lowers collisions; it is not a guarantee.
class ChannelCheck {
 public:
  void configure(std::uint8_t profile) {
    const auto& p = mesh::radio_profile(profile);
    symbol_us_ = static_cast<std::uint32_t>((std::uint64_t(1) << p.spreading_factor) * 1000000 /
                                            p.bandwidth_hz);
    frame_ms_ = mesh::airtime_ms(mesh::kMaxPacketBytes, p);
    busy_until_ = 0;
    found_ = 0;
  }
  // From a preamble to its header is about 21 symbols; a false alarm costs no more than that.
  void preamble(std::uint64_t now) { extend(now + (30 * symbol_us_ + 999) / 1000); }
  void header(std::uint64_t now) { extend(now + frame_ms_); }
  void received() { busy_until_ = 0; }
  bool waiting(std::uint64_t now) const { return now < busy_until_; }
  // Longest the chip's check can take, with 5 ms for its oscillator to start.
  std::uint32_t limit_ms() const { return 12 + 12 * symbol_us_ / 1000; }
  // Whether to hold off after a check that found activity. Interference that never stops must not
  // silence the radio, so a run of them is ignored after a while.
  bool found(std::uint64_t now) {
    if (++found_ > 12) {
      found_ = 0;
      return false;
    }
    busy_until_ = now + frame_ms_ / 8 + (now * 2654435761ULL >> 8) % (frame_ms_ / 2);
    return true;
  }
  void quiet() { found_ = 0; }

 private:
  std::uint32_t symbol_us_ = 256, frame_ms_ = 86;
  std::uint64_t busy_until_ = 0;
  unsigned found_ = 0;
  void extend(std::uint64_t until) {
    if (until > busy_until_)
      busy_until_ = until;
  }
};
class Radio {
 public:
  explicit Radio(Bus& bus) : bus_(bus) {}
  // SX1262 high-power PA: -9 to +22 dBm (or the board's lower maximum), with no boost mode.
  static constexpr bool kHasBoost = false;
  static constexpr int kMaxDbm = REAPER_SX1262_MAX_DBM;
  static constexpr int dbm(mesh::TxLevel level, bool = false) {
    return mesh::tx_level_dbm(level, -9, kMaxDbm);
  }
  static_assert(kMaxDbm > -9 && kMaxDbm <= 22);
  static_assert(kMaxDbm <= mesh::kUs915Lab1.max_power_dbm);
  bool configure(std::uint8_t profile, mesh::TxLevel level, bool boost, bool receive,
                 bool transmit);
  void stop();
  Start transmit(const std::uint8_t*, std::size_t, std::uint64_t now_ms);
  Event poll(std::uint64_t now_ms);
  // How long until the airtime budget allows a frame of this size, after others taking `more_us`.
  std::uint32_t wait_ms(std::uint64_t now, std::size_t size, std::uint32_t more_us = 0) {
    return budget_.wait_ms(now, cost(size) + more_us);
  }
  bool healthy() const { return healthy_; }
  bool transmitting() const { return transmitting_; }
  std::uint8_t chip_mode() const { return chip_mode_; }
  std::uint8_t command_status() const { return command_status_; }
  std::uint16_t device_errors() const { return errors_; }
  bool receiving() const { return receive_; }

 private:
  Bus& bus_;
  mesh::AirtimeBudget budget_{};
  ChannelCheck channel_{};
  std::uint8_t profile_ = mesh::kDefaultProfile;
  bool healthy_ = false, receive_ = false, allow_tx_ = false, transmitting_ = false;
  std::uint8_t chip_mode_ = 0, command_status_ = 0;
  std::uint16_t errors_ = 0;
  std::uint64_t deadline_ = 0;
  mesh::TxLevel level_ = mesh::TxLevel::Low;
  // When a frame was last heard and sent. Timing starts with the first poll after configure.
  bool timed_ = false;
  std::uint64_t heard_ = 0, sent_ = 0;
  bool check(int status);
  bool start();
  bool setup();
  bool settled();
  void refresh(std::uint64_t now);
  mesh::Signal signal();
  bool channel_busy(std::uint64_t now);
  std::uint32_t cost(std::size_t size) const {
    return mesh::airtime_us(size, mesh::radio_profile(profile_)) + 1000;
  }
  bool listen();
};
}  // namespace reaper::radio
