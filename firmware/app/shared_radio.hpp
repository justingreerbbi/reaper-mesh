#pragma once
#include "radio_bus.hpp"
#include "reaper/radio.hpp"
#include <mutex>
// The SX1262 driver for a board that shares its radio between networks (D75). Looking at each
// network in turn takes an answer within a few milliseconds, which the main loop cannot promise
// while it draws or waits for a computer. So a task of its own calls run() for that, and the lock
// here lets both use the radio.
class SharedRadio {
 public:
  using Radio = reaper::radio::Radio;
  static constexpr bool kHasBoost = Radio::kHasBoost;
  static constexpr int dbm(reaper::mesh::TxLevel level, bool boost = false) {
    return Radio::dbm(level, boost);
  }
  explicit SharedRadio(RadioBus& bus) : bus_(bus), radio_(bus) {}
  // Starts the task. Without it, only run() moves a shared radio on.
  bool begin();
  // One piece of work. Returns how long to wait for the chip before the next, in ms.
  std::uint32_t run(std::uint64_t now) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.step(now);
  }
  bool configure(std::uint8_t profile, reaper::mesh::TxLevel level, bool boost, bool receive,
                 bool transmit, bool share = false) {
    const std::lock_guard<std::mutex> lock(mutex_);
    radio_.share(share);
    const bool ok = radio_.configure(profile, level, boost, receive, transmit);
    bus_.wake();
    return ok;
  }
  void stop() {
    const std::lock_guard<std::mutex> lock(mutex_);
    radio_.stop();
  }
  reaper::radio::Start transmit(const std::uint8_t* bytes, std::size_t size, std::uint64_t now) {
    const std::lock_guard<std::mutex> lock(mutex_);
    const auto result = radio_.transmit(bytes, size, now);
    bus_.wake();
    return result;
  }
  reaper::radio::Start transmit_other(const reaper::mesh::OtherFrame& frame, std::uint64_t now) {
    const std::lock_guard<std::mutex> lock(mutex_);
    const auto result = radio_.transmit_other(frame, now);
    bus_.wake();
    return result;
  }
  reaper::radio::Event poll(std::uint64_t now) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.poll(now);
  }
  bool take_other(reaper::mesh::OtherFrame& frame) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.take_other(frame);
  }
  std::uint32_t wait_ms(std::uint64_t now, std::size_t size, std::uint32_t more_us = 0) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.wait_ms(now, size, more_us);
  }
  reaper::radio::ShareCounts counts(reaper::mesh::Net net) {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.counts(net);
  }
  bool sharing() {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.sharing();
  }
  bool healthy() {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.healthy();
  }
  bool transmitting() {
    const std::lock_guard<std::mutex> lock(mutex_);
    return radio_.transmitting();
  }
  std::uint8_t chip_mode() const { return radio_.chip_mode(); }
  std::uint8_t command_status() const { return radio_.command_status(); }
  std::uint16_t device_errors() const { return radio_.device_errors(); }
  static constexpr std::uint32_t lost() { return Radio::lost(); }

 private:
  RadioBus& bus_;
  Radio radio_;
  std::mutex mutex_;
};
