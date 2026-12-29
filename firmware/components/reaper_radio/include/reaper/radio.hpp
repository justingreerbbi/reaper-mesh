#pragma once
#include "reaper/regional.hpp"
#include <array>
#include <cstddef>
#include <cstdint>
// The highest SX1262 setting. A board with a front-end amplifier after the chip sets it lower in
// its build, so High does not overdrive the amplifier (D64); other boards use the chip's +22 dBm.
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
};
enum class Start { Started, Wait, Rejected, Fault };
struct Event {
  bool received = false, tx_done = false, tx_success = false;
  std::size_t size = 0;
  std::array<std::uint8_t, mesh::kMaxPacketBytes> bytes{};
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
  bool configure(mesh::TxLevel level, bool boost, bool receive, bool transmit);
  void stop();
  Start transmit(const std::uint8_t*, std::size_t, std::uint64_t now_ms);
  Event poll(std::uint64_t now_ms);
  bool healthy() const { return healthy_; }
  bool transmitting() const { return transmitting_; }
  std::uint8_t chip_mode() const { return chip_mode_; }
  std::uint8_t command_status() const { return command_status_; }
  std::uint16_t device_errors() const { return errors_; }
  bool receiving() const { return receive_; }

 private:
  Bus& bus_;
  mesh::AirtimeBudget budget_{};
  bool healthy_ = false, receive_ = false, allow_tx_ = false, transmitting_ = false;
  std::uint8_t chip_mode_ = 0, command_status_ = 0;
  std::uint16_t errors_ = 0;
  std::uint64_t deadline_ = 0;
  bool check(int status);
  bool listen();
};
}  // namespace reaper::radio
