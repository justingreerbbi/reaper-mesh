#include "reaper/radio_packet.hpp"
#include "reaper/protocol.hpp"
#include <cstring>
namespace reaper::mesh {
namespace {
std::uint64_t read(const std::uint8_t* p, unsigned size) {
  std::uint64_t v = 0;
  for (unsigned i = 0; i < size; ++i)
    v |= std::uint64_t(p[i]) << (i * 8);
  return v;
}
}  // namespace
PositionReport position_report(const Packet& p) {
  if (p.bytes[0] != 2)
    return {};
  const auto* extra = p.bytes.data() + 2 + p.bytes[1] + (p.kind == PacketKind::Presence ? 8 : 0);
  return {extra[0], static_cast<std::uint32_t>(read(extra + 1, 4)),
          static_cast<std::uint32_t>(read(extra + 5, 4)),
          static_cast<std::uint32_t>(read(extra + 9, 4))};
}
bool from_repeater(const Packet& p) {
  return p.kind == PacketKind::Presence && p.bytes[0] == 3;
}
bool valid_message_payload(const std::uint8_t* bytes, std::size_t size) {
  return bytes && size && size <= kMaxMessageBytes;
}
bool readable_by_any_agent(const std::uint8_t* bytes, std::size_t size) {
  // An envelope of any version is not text, whatever its bytes look like.
  return valid_message_payload(bytes, size) &&
         !(size >= 4 && bytes[0] == 'R' && bytes[1] == 'M' && bytes[2] == 'E' && bytes[3] < 32) &&
         protocol::valid_message_text(bytes, size);
}
bool valid_frame_layout(const std::uint8_t* bytes, std::size_t size) {
  if (!bytes || size < kMinFrameBytes || size > kMaxPacketBytes)
    return false;
  const bool sized =
      bytes[0] == kFrameByte || (bytes[0] == kRoutedFrameByte && size >= kMinRoutedBytes) ||
      (bytes[0] == kNetworkFrameByte && size == kProofFrameBytes && bytes[14] == kNetworkTypeProof);
  const auto hops = bytes[kFrameHopsAt];
  return sized && !(hops & 0x88) && (hops & 7) <= ((hops >> 4) & 7);
}
bool valid_packet(const Packet& p) {
  if (!p.key.origin || p.key.origin == kBroadcast || !p.destination || !p.key.sequence ||
      !p.key.boot || p.hops > kMaxHops || p.size > kFragmentBytes ||
      p.channel == ChannelSet::kNoChannel)
    return false;
  // Only messages, their acknowledgments and link tests have a hidden form, for one channel or one
  // pair of nodes.
  if (p.hidden && ((p.kind != PacketKind::Data && p.kind != PacketKind::Ack &&
                    p.kind != PacketKind::LinkTest && p.kind != PacketKind::LinkTestReply) ||
                   (p.channel == 0) == (p.destination == kBroadcast)))
    return false;
  // An ACK never asks for a route, and a message never answers one.
  if (p.route.kind != RouteKind::None &&
      (!p.hidden || p.channel || p.route.kind > RouteKind::Answer ||
       (p.kind != PacketKind::Data && p.kind != PacketKind::Ack) ||
       p.route.kind == (p.kind == PacketKind::Ack ? RouteKind::Learn : RouteKind::Answer)))
    return false;
  // Messages ask for names, and their ACKs carry them.
  if (p.kind == PacketKind::Ack ? p.route.ask : p.route.named)
    return false;
  if (p.kind == PacketKind::Ack)
    return !p.channel && p.destination != kBroadcast && !p.count && !p.index && !p.total && !p.size;
  if (p.kind == PacketKind::LinkTest || p.kind == PacketKind::LinkTestReply) {
    const bool reply = p.kind == PacketKind::LinkTestReply;
    // One frame to one node, never relayed.
    return p.destination != kBroadcast && !p.channel && !p.hops && p.count == 1 && !p.index &&
           (p.bytes[0] == 1 || p.bytes[0] == 2) &&
           p.size == (!reply            ? kLinkTestBytes
                      : p.bytes[0] == 2 ? kLinkReportBytes
                                        : kLinkReplyBytes) &&
           p.total == p.size &&
           (!reply || (read(p.bytes.data() + 1, 4) != 0 && read(p.bytes.data() + 5, 4) != 0));
  }
  if (p.kind == PacketKind::Beacon || p.kind == PacketKind::Discover ||
      p.kind == PacketKind::Presence) {
    const bool reply = p.kind == PacketKind::Presence;
    // Controls are never relayed: hops and the hop limit are both zero.
    if (p.channel || p.hops || p.count != 1 || p.index || p.total != p.size || p.size < 2 ||
        p.bytes[0] < 1 || p.bytes[0] > (reply ? 3 : 2) || p.bytes[1] > 64 ||
        p.size != 2u + p.bytes[1] + (reply ? 8u : 0u) + (p.bytes[0] == 2 ? 13u : 0u) ||
        (reply ? p.destination == kBroadcast : p.destination != kBroadcast))
      return false;
    if (p.bytes[0] == 2) {
      if (p.kind == PacketKind::Discover)
        return false;  // Requests stay v1 so old listeners can respond.
      const auto position = position_report(p);
      if (position.source != 1 || position.latitude > 1800000000 ||
          position.longitude > 3600000000U || position.age_ms)
        return false;
    }
    if (p.bytes[1] && !protocol::valid_message_text(p.bytes.data() + 2, p.bytes[1]))
      return false;
    for (std::size_t i = 2; i < 2u + p.bytes[1]; ++i)
      if (p.bytes[i] < 32 || p.bytes[i] == 127)
        return false;
    if (reply) {
      const auto* parent = p.bytes.data() + 2 + p.bytes[1];  // The request's boot and sequence.
      if (!read(parent, 4) || !read(parent + 4, 4))
        return false;
    }
    return true;
  }
  // A private channel's messages are always hidden, and go to everyone on it.
  if (p.channel && (!p.hidden || p.destination != kBroadcast))
    return false;
  if (p.kind != PacketKind::Data || !p.total || p.total > kMaxMessageBytes ||
      p.count != (p.total + kFragmentBytes - 1) / kFragmentBytes || p.index >= p.count)
    return false;
  const auto expected = p.index + 1 < p.count ? kFragmentBytes : p.total - p.index * kFragmentBytes;
  return p.size == expected;
}
}  // namespace reaper::mesh
