#pragma once
#include "reaper/configuration.hpp"
#include "reaper/link_test.hpp"
namespace reaper::device {
struct RadioInfo {
  Text<64> state{}, reason{};
  bool probe = false;
  bool tx_boost = false;        // This board's radio has a transmit boost mode.
  bool other_networks = false;  // This board can use Meshtastic and MeshCore for Public (D75).
  bool repeater = false;        // It is working as a repeater now, and `health` is kept (D90).
  Health health{};              // The board fills in the battery.
  // The time an agent gave, in seconds since 1970, and when on this board's clock. Zero if none.
  std::uint32_t unix_time = 0;
  std::uint64_t unix_time_at = 0;
  bool heard = false;  // `signal` is that of the last valid frame.
  mesh::Signal signal{};
  std::uint32_t transmitted = 0, received = 0, revision = 0, heap_free = 0, stack_free = 0;
};
struct InboxItem {
  bool used = false;
  std::uint32_t sequence = 0, channel = 0;
  Text<64> origin{}, message_id{}, destination{};
  std::array<std::uint8_t, 1024> bytes{};
  std::size_t size = 0;
};
class Inbox {
 public:
  static constexpr std::size_t kCapacity = 8;
  bool append(const Text<64>& origin, const Text<64>& message_id, const Text<64>& destination,
              std::uint32_t channel, const std::uint8_t*, std::size_t);
  // Whether the next message would push out one from this network, not from another (D75).
  bool next_replaces_own() const;
  const InboxItem* find(std::uint32_t sequence) const;
  std::uint32_t oldest() const;
  std::uint32_t latest() const { return sequence_; }

 private:
  std::array<InboxItem, kCapacity> items_{};
  std::uint32_t sequence_ = 0;
};
}  // namespace reaper::device
