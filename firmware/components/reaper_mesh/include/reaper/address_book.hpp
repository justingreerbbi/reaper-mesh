#pragma once
#include "reaper/crypto.hpp"
#include "reaper/radio_packet.hpp"
// Address keys (D77): docs/reference/radio-protocol.md. One lets this radio recognize a hidden
// frame for a channel or from a person, and make one. It can't read a message: agents derive
// address keys one way from the keys that can, and load them. They are held in memory only.
namespace reaper::mesh {
// How a hidden packet is laid out inside its network frame: its kind byte, a 2-byte address that
// changes every frame, the sealed header and body, and a tag.
inline constexpr std::uint8_t kHiddenKind = 8;
inline constexpr std::size_t kHiddenAddressBytes = 2, kHiddenDirectHeader = 12,
                             kHiddenChannelHeader = 20, kHiddenPrefix = 1 + kHiddenAddressBytes,
                             kMaxHidden = kHiddenPrefix + kHiddenChannelHeader + kFragmentBytes +
                                          crypto::kCcmTagBytes;
using Nonce = std::array<std::uint8_t, 8>;
class AddressBook {
 public:
  static constexpr std::size_t kChannels = 7, kPeers = 64;
  // Adds or replaces one. False for an invalid name. A full list gives up the person least recently
  // used, or refuses another channel.
  bool set_channel(std::uint32_t channel, const crypto::Key&);
  bool set_peer(std::uint64_t node, const crypto::Key&);
  void clear();
  bool has_channel(std::uint32_t channel) const;
  bool has_peer(std::uint64_t node) const;
  std::size_t channels() const { return count(channels_); }
  std::size_t peers() const { return count(peers_); }
  // The key of a route between this radio and `node`, set by the frame that answers for it (D85).
  // Both ends can work it out, so neither takes a stranger's word for it.
  bool route_key(std::uint64_t node, const Nonce&, RouteKey& out) const;
  // Writes a hidden packet, from its kind byte to its tag. `self` is this radio.
  bool seal(const Packet&, std::uint64_t self, const Nonce&, std::uint8_t* out, std::size_t& size);
  // Whether this radio knows who the packet is for. Only then is `out` set, and its sender really
  // holds the key. It still has to pass valid_packet.
  bool open(const std::uint8_t* hidden, std::size_t size, std::uint64_t self, const Nonce&,
            Packet& out);

 private:
  struct Entry {
    std::uint64_t name = 0;  // A channel ID or a node. Zero is unused.
    std::uint32_t used = 0;
    crypto::Key find{}, seal{};
  };
  template <std::size_t N>
  static std::size_t count(const std::array<Entry, N>& entries) {
    std::size_t n = 0;
    for (const auto& entry : entries)
      n += entry.name != 0;
    return n;
  }
  static bool derive(Entry&, std::uint64_t name, const crypto::Key&);
  bool try_open(const Entry&, bool channel, const std::uint8_t* hidden, std::size_t size,
                std::uint64_t self, const Nonce&, Packet& out);
  Entry* peer(std::uint64_t node);
  const Entry* peer(std::uint64_t node) const;
  std::array<Entry, kChannels> channels_{};
  std::array<Entry, kPeers> peers_{};
  std::uint32_t clock_ = 0;
};
}  // namespace reaper::mesh
