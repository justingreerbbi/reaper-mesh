#include "reaper/radio_packet.hpp"
#include <iostream>
#include <string>
#include <cstring>
namespace m = reaper::mesh;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
m::Packet sample() {
  m::Packet p{};
  p.key.origin = 0x0102030405060708ULL;
  p.destination = m::kBroadcast;
  p.key.boot = 1;
  p.key.sequence = 1;
  p.hops = 3;
  p.count = 1;
  p.total = p.size = 2;
  p.bytes[0] = 'h';
  p.bytes[1] = 'i';
  return p;
}
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  auto p = sample();
  if (scenario == "encrypted") {
    // Only plain text is readable by any agent. An envelope of any version is not.
    const std::uint32_t channel = 0x9c41e2a7;
    std::array<std::uint8_t, 77> envelope{};
    envelope.fill('x');
    std::memcpy(envelope.data(), "RME", 3);
    for (std::uint8_t version : {1, 2, 3, 4}) {
      envelope[3] = version;
      CHECK(!m::readable_by_any_agent(envelope.data(), envelope.size()));
    }
    CHECK(m::readable_by_any_agent(reinterpret_cast<const std::uint8_t*>("plain"), 5));
    // Firmware carries anything of a legal size, and only agents decide what it means.
    const std::array<std::uint8_t, 3> binary{0xff, 0x00, 0xfe};
    CHECK(m::valid_message_payload(binary.data(), binary.size()));
    CHECK(!m::readable_by_any_agent(binary.data(), binary.size()));
    CHECK(m::valid_message_payload(envelope.data(), envelope.size()));
    CHECK(!m::valid_message_payload(envelope.data(), 0));
    CHECK(!m::valid_message_payload(nullptr, 1));
    CHECK(!m::valid_message_payload(envelope.data(), m::kMaxMessageBytes + 1));
    // A private channel's packet is hidden and for everyone on it, or it isn't valid (D77).
    p.channel = channel;
    CHECK(!m::valid_packet(p));
    p.hidden = true;
    CHECK(m::valid_packet(p));
    p.destination = 42;
    CHECK(!m::valid_packet(p));
    p.channel = 0;
    CHECK(m::valid_packet(p));
    p.destination = m::kBroadcast;
    CHECK(!m::valid_packet(p));  // Public is never hidden.
    p.channel = 0xffffffff;
    CHECK(!m::valid_packet(p));
  } else if (scenario == "validation") {
    CHECK(m::valid_packet(p));
    p.total = 1024;
    p.count = 7;
    p.size = 160;
    CHECK(m::valid_packet(p));
    p.index = 6;
    p.size = 64;
    CHECK(m::valid_packet(p));
    p.size = 65;
    CHECK(!m::valid_packet(p));
    p = sample();
    p.key.boot = 0;
    CHECK(!m::valid_packet(p));
    p = sample();
    p.key.sequence = 0;
    CHECK(!m::valid_packet(p));
    p = sample();
    p.hops = 8;
    CHECK(!m::valid_packet(p));
    p = sample();
    p.count = 7;
    CHECK(!m::valid_packet(p));
    p = sample();
    p.kind = m::PacketKind::Ack;
    p.total = p.size = p.count = 0;
    CHECK(!m::valid_packet(p));  // ACKs are never broadcast.
    p.destination = 42;
    CHECK(m::valid_packet(p));
  } else
    return 3;
  std::cout << "ok " << scenario << '\n';
}
