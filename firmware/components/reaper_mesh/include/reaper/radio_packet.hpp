#pragma once
#include <array>
#include <cstdint>
#include <cstddef>
#include <limits>
namespace reaper::mesh {
// Radio version 3 frames (see frame.hpp). An open packet has 58 bytes around its body, which is the
// most of any kind. A hidden one has 57 on a channel and 49 between two nodes, and its body is
// padded to a multiple of 16 bytes, so its length says less.
inline constexpr std::size_t kFragmentBytes = 160, kMaxMessageBytes = 1024, kMinPacketBytes = 58,
                             kMaxPacketBytes = kMinPacketBytes + kFragmentBytes,
                             kHiddenPadBytes = 16;
static_assert(kFragmentBytes % kHiddenPadBytes == 0);
inline constexpr std::uint8_t kFrameByte = 0x03;
// A network frame, which a radio with only the relay key can read (D52). Its first byte is version
// 3 with flag bit 4 set. The only type so far is an epoch proof: 14 clear bytes, the type, a
// 32-byte proof and the relay tag.
inline constexpr std::uint8_t kNetworkFrameByte = 0x13, kNetworkTypeProof = 1;
// A private message between two nodes, or its ACK, with a route note after the clear bytes (D85).
// Its first byte is version 3 with flag bit 5 set.
inline constexpr std::uint8_t kRoutedFrameByte = 0x23;
// The shortest a frame can be: the clear bytes, a kind and both tags. Radio drivers filter on it.
inline constexpr std::size_t kProofFrameBytes = 51, kMinFrameBytes = 27;
// Where the hops and the nonce are, for relays.
inline constexpr std::size_t kFrameHopsAt = 1, kFrameNonceAt = 2;
inline constexpr std::uint64_t kBroadcast = std::numeric_limits<std::uint64_t>::max();
enum class PacketKind : std::uint8_t {
  Data = 1,
  Ack = 2,
  Beacon = 3,
  Discover = 4,
  Presence = 5,
  LinkTest = 6,
  LinkTestReply = 7
};
// A link test is one version byte. Its answer is the version, the test's boot counter and sequence
// (4 bytes each), the RSSI and SNR it was heard at, and the seconds until the next answer (D66).
// Version 2 also asks how a repeater is, and its answer adds the battery's percent (255 if unknown)
// and voltage (in 20 mV, 0 if unknown), and the seconds and frames passed on since it started (4
// bytes each) (D90). Other radios answer it with version 1.
inline constexpr std::size_t kLinkTestBytes = 1, kLinkReplyBytes = 12, kLinkReportBytes = 22,
                             // The longer of the open and hidden forms, for airtime.
    kLinkTestFrameBytes = 65, kLinkReplyFrameBytes = kMinPacketBytes + kLinkReplyBytes,
                             kLinkReportFrameBytes = kMinPacketBytes + kLinkReportBytes;
struct MessageKey {
  std::uint64_t origin = 0;
  std::uint32_t boot = 0;  // Persisted counter; a new value after every reboot.
  std::uint32_t sequence = 0;
  bool operator==(const MessageKey& other) const {
    return origin == other.origin && boot == other.boot && sequence == other.sequence;
  }
};
// How a private message finds its way (D85). Learn: everyone passes the message on, and `label` is
// the mark of the radio that sent this copy. Answer: the ACK of one, passed on by everyone, which
// names in `label` the radio whose copy arrived and hands the radios it goes back through the
// route's key. Follow: only radios holding the route's key pass it on, and `label` proves the route
// to them. Labels are 3 bytes and differ in every frame.
enum class RouteKind : std::uint8_t { None = 0, Learn = 1, Follow = 2, Answer = 3 };
using RouteKey = std::array<std::uint8_t, 8>;
// The most radios that can pass one message on. It is all the clear hop bits hold.
inline constexpr std::uint8_t kMaxHops = 7;
// A place for each of them.
inline constexpr std::size_t kRouteNames = kMaxHops;
struct RouteNote {
  RouteKind kind = RouteKind::None;
  std::uint32_t label = 0;
  // On air only in an Answer: the route's key, and how many radios have joined the route so far.
  RouteKey key{};
  std::uint8_t relays = 0;
  // On a message, asks the radios on the way to sign the ACK (D86). Sent only when its sender chose
  // to see routes.
  bool ask = false;
  // On an ACK that was asked for: a place for each radio it goes back through, nearest the
  // recipient first, and zero where nobody has signed.
  bool named = false;
  std::array<std::uint32_t, kRouteNames> names{};
};
constexpr std::size_t route_note_bytes(const RouteNote& note) {
  return note.kind == RouteKind::None
             ? 0
             : (note.kind == RouteKind::Answer ? 12 : 4) + (note.named ? 3 * kRouteNames : 0);
}
inline constexpr std::size_t kMaxRouteNoteBytes = 12 + 3 * kRouteNames;
// Clear bytes, the shortest note, a hidden ACK between two nodes, and both tags.
inline constexpr std::size_t kMinRoutedBytes = 53;
struct Packet {
  PacketKind kind = PacketKind::Data;
  std::uint32_t channel = 0;
  MessageKey key{};
  std::uint64_t destination = 0;
  std::uint8_t count = 0, index = 0, hops = 0, size = 0;
  std::uint16_t total = 0;
  std::array<std::uint8_t, kFragmentBytes> bytes{};
  // Whether its header is under an address key (address_book.hpp), so only the people it concerns
  // can read it. When sealing, a hidden packet is never sent any other way.
  bool hidden = false;
  // Only on a hidden message between two nodes and its ACK.
  RouteNote route{};
};
// How much a hidden body takes on air.
constexpr std::size_t padded(std::size_t size) {
  return (size + kHiddenPadBytes - 1) / kHiddenPadBytes * kHiddenPadBytes;
}
// Channels this node uses, by on-air channel ID (D45). Public (ID 0) is always a member.
struct ChannelSet {
  std::array<std::uint32_t, 8> ids{};
  std::uint8_t count = 1;
  bool contains(std::uint32_t id) const {
    for (std::uint8_t i = 0; i < count; ++i)
      if (ids[i] == id)
        return true;
    return false;
  }
  bool add(std::uint32_t id) {
    if (contains(id))
      return true;
    if (count >= ids.size() || id == kNoChannel)
      return false;
    ids[count++] = id;
    return true;
  }
  static constexpr std::uint32_t kNoChannel = 0xffffffff;
};
// How a frame was heard, as agents and link tests carry it: dBm + 200, and quarter-dB of SNR + 128.
struct Signal {
  std::uint8_t rssi = 0, snr = 0;
};
// Whether a frame was heard too close to the limit to build a route on (D85). Zero is unknown.
constexpr bool weak_signal(const Signal& signal, std::uint8_t spreading_factor) {
  // The weakest a LoRa receiver can read is -7.5 dB at SF7, and 2.5 dB less for each step up.
  constexpr int kMarginQuarterDb = 20;
  const int floor = -30 - 10 * (spreading_factor - 7);
  return signal.snr && signal.snr - 128 < floor + kMarginQuarterDb;
}
constexpr Signal make_signal(int rssi_dbm, int snr_quarter_db) {
  const auto byte = [](int value) {
    return static_cast<std::uint8_t>(value < 0 ? 0 : value > 255 ? 255 : value);
  };
  return {byte(rssi_dbm + 200), byte(snr_quarter_db + 128)};
}
struct PositionReport {
  std::uint8_t source = 0;
  std::uint32_t latitude = 0, longitude = 0, age_ms = 0;
};
// Call only after valid_packet: v1 has no position; v2 appends one fixed-position report.
PositionReport position_report(const Packet&);
// A presence reply of version 3 is a version 1 reply from a repeater (D92).
bool from_repeater(const Packet&);
bool valid_packet(const Packet&);
// A radio version 3 frame's layout, before any cryptography. Radio drivers use this to drop noise.
bool valid_frame_layout(const std::uint8_t*, std::size_t);
// Firmware carries any message of a legal size without understanding it (D41, D50). What the bytes
// mean is for agents to decide.
bool valid_message_payload(const std::uint8_t*, std::size_t);
// Plain text. An agent that does not declare it handles other payloads gets a placeholder for
// anything else.
bool readable_by_any_agent(const std::uint8_t*, std::size_t);
}  // namespace reaper::mesh
