#pragma once
#include <cstdio>
#include "reaper/configuration.hpp"
#include "reaper/radio_packet.hpp"
#include <cstdint>
namespace reaper::device {
enum class MessageState { Receiving, Queued, Transmitted, Acknowledged, Failed, Rejected, Unknown };
const char* message_state(MessageState);
struct MessageReceipt {
  MessageState state = MessageState::Unknown;
  std::uint32_t received = 0;
  Text<64> message_id{}, reason{};
  std::uint32_t route = 0;
  Text<64> path_key{}, path{};
};
struct MessageRecord {
  bool used = false;
  Text<75> request{};
  Text<64> destination{}, message_id{};
  std::uint32_t channel = 0, count = 0, received = 0;
  // Whether its agent allows it to go without a hidden header, for someone whose key isn't known.
  bool open = false;
  std::array<std::uint8_t, 1024> bytes{};
  std::size_t size = 0;
  std::uint64_t deadline = 0;
  MessageState state = MessageState::Receiving;
  Text<64> reason{};
  // For an acknowledged message that followed a learned route: 1, plus the radios it went through.
  std::uint32_t route = 0;
  // Whether its agent asked to see the radios it goes through, and what came back (D86): the key to
  // their names, and 3 bytes for each in order, both as hex. No key means that it isn't known, and
  // a key alone that it went straight there.
  bool trace = false;
  Text<64> path_key{}, path{};
};
// Single serialized execution context, no allocation, no implicit radio success.
// The boot part of a message ID. Sender and receiver must build the same ID from a frame's boot
// counter, so agents on both ends can correlate a message. USB keeps its 32-digit form.
inline Text<64> boot_identity(std::uint32_t boot) {
  char text[33]{};
  std::snprintf(text, sizeof(text), "%032lx", static_cast<unsigned long>(boot));
  Text<64> identity{};
  identity.assign(reinterpret_cast<const std::uint8_t*>(text), 32);
  return identity;
}
class MessageQueue {
 public:
  static constexpr std::size_t kCapacity = 8;
  explicit MessageQueue(Text<64> boot) : boot_(boot) {}
  MessageReceipt submit(const Text<64>& owner, const Text<75>& id, std::uint32_t channel,
                        const Text<64>& destination, std::uint32_t part, std::uint32_t count,
                        const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
                        bool open = false, bool trace = false);
  MessageReceipt query(const Text<75>& id) const;
  void tick(std::uint64_t now);
  void channels(const mesh::ChannelSet& enabled) { channels_ = enabled; }
  // How long a queued message may take, from the radio preset.
  void deadline(std::uint32_t ms) { deadline_ms_ = ms; }
  void quiesce();
  bool fail(const Text<64>& message_id, const char* reason);
  bool local_accept(const Text<64>& message_id);
  bool transmitted(const Text<64>& message_id, std::uint64_t now);
  bool acknowledge(const Text<64>& message_id, const Text<64>& destination, std::uint64_t now,
                   std::uint32_t route = 0);
  // Takes the way a message went. It can come a moment after the acknowledgment.
  bool traced(const Text<64>& message_id, const std::uint8_t* key, std::size_t key_size,
              const std::uint32_t* names, std::size_t count);
  const std::array<MessageRecord, kCapacity>& records() const { return records_; }

 private:
  struct Owner {
    Text<64> id{};
    std::uint32_t highest = 0;
    bool used = false;
  };
  Text<64> boot_{};
  std::array<MessageRecord, kCapacity> records_{};
  std::array<Owner, 8> owners_{};
  mesh::ChannelSet channels_{};
  std::uint32_t counter_ = 0, deadline_ms_ = mesh::kFastTiming.deadline_ms;
  std::size_t next_ = 0;
};
}  // namespace reaper::device
