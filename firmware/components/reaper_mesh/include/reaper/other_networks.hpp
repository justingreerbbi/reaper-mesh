#pragma once
#include "reaper/crypto.hpp"
#include "reaper/regional.hpp"
#include <array>
#include <cstddef>
#include <cstdint>
// Public on Meshtastic and MeshCore (D75). A radio that shares its time also reads and sends plain
// text on each network's default public channel, in that network's own format. Both keys are
// published by those projects, so nothing here is private. The Meshtastic format is written from
// its public documentation and protocol definitions; the MeshCore format follows its MIT-licensed
// source (docs/contributing/third-party-notices.md).
namespace reaper::mesh {
enum class Net : std::uint8_t { Reaper = 0, Meshtastic = 1, MeshCore = 2 };
inline constexpr std::size_t kNetCount = 3, kMaxOtherBytes = 255;
// The US defaults of both projects, checked 2026-12-30: Meshtastic's Long Fast on its default slot,
// and MeshCore's USA/Canada preset.
inline constexpr RegionalProfile kMeshtasticLongFast{906875000, 250000, 11, 1, 22, 16, 0x2b};
inline constexpr RegionalProfile kMeshCoreUs{910525000, 62500, 7, 1, 22, 32, 0x12};
constexpr const RegionalProfile& net_profile(Net net) {
  return net == Net::Meshtastic ? kMeshtasticLongFast
         : net == Net::MeshCore ? kMeshCoreUs
                                : kUs915Long1;
}
// Text with a limit, always whole UTF-8 characters.
struct ShortText {
  std::array<char, 41> bytes{};  // Zero-terminated.
  std::size_t size = 0;
};
struct OtherFrame {
  Net net = Net::Meshtastic;
  std::size_t size = 0;
  std::array<std::uint8_t, kMaxOtherBytes> bytes{};
};
// A Public message from another network. The text already starts with the sender's name and ": ",
// so it reads the same on every agent and can never be taken for a Reaper Mesh envelope.
struct OtherMessage {
  Net net = Net::Meshtastic;
  std::uint32_t sender = 0;  // Meshtastic's node number, or a hash of a MeshCore name.
  std::uint32_t id = 0;
  std::size_t size = 0;
  std::array<std::uint8_t, 320> text{};
};
// Serialized core with no radio, clock or allocation of its own.
class OtherNetworks {
 public:
  static constexpr std::uint64_t kSendMs = 60000;  // Give up on a frame after this.
  static constexpr std::uint64_t kNameMs =
      3 * 60 * 60 * 1000;  // Between sends of this node's name.
  OtherNetworks(std::uint32_t node, const crypto::Key& seed) : node_(node), seed_(seed) {}
  // True when this is a text message not heard before.
  bool receive(Net, const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
               OtherMessage& out);
  // Queues one frame for each network. `unix_time` is for MeshCore, whose messages carry the time;
  // zero when unknown. Text that does not fit is shortened and ends in an ellipsis.
  bool send(const std::uint8_t* text, std::size_t size, const char* name, std::uint32_t unix_time,
            std::uint64_t now);
  // The next frame to send, which stays queued until complete_tx.
  const OtherFrame* next_tx(std::uint64_t now);
  void complete_tx(bool success, std::uint64_t now);
  void clear();
  static bool meshcore_text(const std::uint8_t* text, std::size_t size, const char* name,
                            std::uint32_t time, OtherFrame&);
  static bool meshtastic_text(const std::uint8_t* text, std::size_t size, std::uint32_t node,
                              std::uint32_t id, OtherFrame&);
  static bool meshtastic_name(const char* name, std::uint32_t node, std::uint32_t id, OtherFrame&);

 private:
  struct Pending {
    bool used = false;
    std::uint8_t failures = 0;
    std::uint64_t deadline = 0, due = 0;
    OtherFrame frame{};
  };
  struct Name {
    std::uint32_t node = 0;
    ShortText text{};
  };
  std::uint32_t node_, counter_ = 0;
  crypto::Key seed_;
  std::array<Pending, 6> pending_{};  // In the order they go out.
  std::array<Name, 32> names_{};
  std::array<std::uint64_t, 48> seen_{};
  std::size_t next_name_ = 0, next_seen_ = 0;
  std::uint64_t named_at_ = 0;
  // The latest time heard from a MeshCore sender, for a node that was never told the time.
  std::uint32_t heard_time_ = 0;
  std::uint64_t heard_time_at_ = 0;
  std::uint32_t packet_id();
  bool seen(Net, std::uint64_t mark);
  Pending* queue(std::uint64_t now);
  bool receive_meshtastic(const std::uint8_t*, std::size_t, OtherMessage&);
  bool receive_meshcore(const std::uint8_t*, std::size_t, std::uint64_t now, OtherMessage&);
};
}  // namespace reaper::mesh
