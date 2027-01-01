#pragma once
#include "reaper/crypto.hpp"
#include <array>
#include <cstddef>
#include <cstdint>

namespace reaper::device {
// Where a board keeps a new firmware image until all of it has arrived and been checked (D91). The
// running firmware is never written over while an image arrives, so a transfer that stops half way
// costs nothing.
class UpdatePlatform {
 public:
  // The largest image the board can hold next to the one it runs.
  virtual std::uint32_t capacity() const = 0;
  // Each returns nullptr, or the reason it could not.
  virtual const char* begin(std::uint32_t size) = 0;
  // The pieces come in order and without gaps.
  virtual const char* write(std::uint32_t offset, const std::uint8_t* data, std::size_t size) = 0;
  virtual bool read(std::uint32_t offset, std::uint8_t* out, std::size_t size) = 0;
  // All of it arrived and matches: make it what the board starts next.
  virtual const char* accept(std::uint32_t size) = 0;
  virtual void cancel() = 0;
  // Restarts into the accepted image.
  virtual void restart() = 0;
  // Whether a paired phone may update this board without a press of its button. Kept in storage.
  virtual bool allowed() const = 0;
  virtual bool allow(bool) = 0;

 protected:
  ~UpdatePlatform() = default;
};

// Every image carries this text once, so a board can tell what it was sent before starting it:
// 0x01 "reaper-fw:" board ":" firmware 0x02.
const char* firmware_marker();

// Takes a firmware image from an agent in blocks, checks it and starts it. An image is only
// accepted whole, with the SHA-256 the agent promised, for this board, and not older than the one
// running. The transfer survives a lost link: an agent that begins the same image again carries on
// from the last block.
class Updater {
 public:
  static constexpr std::uint32_t kBlockBytes = 1024;
  // How long a press of the button permits an update over Bluetooth.
  static constexpr std::uint64_t kApprovalMs = 120000;
  // A transfer nobody has continued for this long is given up.
  static constexpr std::uint64_t kIdleMs = 600000;
  static constexpr std::uint64_t kRestartMs = 750;
  // A block is the image's offset (4 bytes, least significant first), the first 4 bytes of its
  // SHA-256 and the data. The first byte of every bulk payload says what it carries.
  static constexpr std::uint8_t kBulkFirmware = 1;
  static constexpr std::size_t kBlockHeader = 9;
  enum class State : std::uint8_t { Idle, Receiving, Restarting, Failed };

  explicit Updater(UpdatePlatform& platform) : platform_(platform) {}
  // The button was held: someone is at the board.
  void approve(std::uint64_t now) {
    approved_at_ = now;
    approved_ = true;
  }
  std::uint32_t approved_seconds(std::uint64_t now) const;
  // `physical` is a cable. Each returns nullptr, or the reason for refusing.
  const char* begin(std::uint32_t size, const crypto::Key& sha256, bool physical,
                    std::uint64_t now);
  const char* block(const std::uint8_t* data, std::size_t size, std::uint64_t now);
  const char* finish(std::uint64_t now);
  void cancel();
  const char* allow(bool on, bool physical, std::uint64_t now);
  bool allowed() const { return platform_.allowed(); }
  void tick(std::uint64_t now);
  // The new firmware is ready and its last reply has had time to leave.
  bool due(std::uint64_t now) const {
    return state_ == State::Restarting && now - last_ >= kRestartMs;
  }
  void restart() { platform_.restart(); }
  State state() const { return state_; }
  std::uint32_t received() const { return received_; }
  std::uint32_t size() const { return size_; }
  const crypto::Key& sha256() const { return sha256_; }

 private:
  bool permitted(bool physical, std::uint64_t now) const {
    return physical || platform_.allowed() || approved_seconds(now);
  }
  const char* check();
  const char* fail(const char* reason);

  UpdatePlatform& platform_;
  State state_ = State::Idle;
  std::uint32_t size_ = 0, received_ = 0;
  crypto::Key sha256_{};
  std::uint64_t approved_at_ = 0, last_ = 0;
  bool approved_ = false;
};
}  // namespace reaper::device
