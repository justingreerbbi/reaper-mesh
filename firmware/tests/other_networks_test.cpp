#include "reaper/other_networks.hpp"
#include <cstring>
#include <iostream>
#include <string>
namespace m = reaper::mesh;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
namespace {
// Made outside this project: the Meshtastic frames with its published protocol definitions and the
// Python cryptography library, the MeshCore ones with that library, following its packet format.
constexpr char kMtText[] =
    "ffffffffd4c3b2a144332211630800d4e61240bafc0812cc0e58aa25fbdba8569237b628521952d87e293e1eab8729"
    "e214309c4c3b125871b6bbec7e42";
constexpr char kMtName[] =
    "ffffffffd4c3b2a188776655630800d4f90d9c3b2873ca49e291ed2be20f45119641f383781c6b715e1d6bb458a345"
    "f548457ac4";
constexpr char kMtRelayed[] =
    "ffffffffefbeadde04030201a108007773e3ecf4d85b684c201db0c0c2daa8786e631787c0427c85";
constexpr char kMtOther[] =
    "ffffffffefbeadde05030201630800efcb86e1553c873bd387db77f92330cc9c19e65397a5186423bac58938513c36"
    "6be6bc5f3cbb18df2306a451e8cda5b87e12e387b1cdae1dcbd7f1958d03218c96711cc9b203264d5ac397c264";
constexpr char kMcText[] =
    "15001122332c31b4af9d5582a043d9a1a04f9ab3616ebda48ee67d8a6dc8fd0e524788f25dac026bbcaf07399dcdad"
    "b9c6040c5811";
constexpr char kMcPath[] =
    "1503aabbcc117747d3943ce60649c1f742086a23b53c8d557d8f70f0fc707b4a871a94fd954462d9";
constexpr char kMcTransport[] =
    "140102030442aabbccdd11c05b5870d887809783080691e9714a6b2f1ea2c6922501fb2d67d207609cd472732e";
constexpr std::uint32_t kNode = 0xa1b2c3d4, kMe = 0x11111111;
struct Bytes {
  std::uint8_t data[300]{};
  std::size_t size = 0;
};
Bytes hex(const char* text) {
  Bytes out;
  const auto digit = [](char c) { return c <= '9' ? c - '0' : c - 'a' + 10; };
  for (; text[0]; text += 2)
    out.data[out.size++] = static_cast<std::uint8_t>(digit(text[0]) << 4 | digit(text[1]));
  return out;
}
const std::uint8_t* raw(const char* text) {
  return reinterpret_cast<const std::uint8_t*>(text);
}
bool same(const m::OtherFrame& frame, const char* expected) {
  const auto bytes = hex(expected);
  return frame.size == bytes.size && !std::memcmp(frame.bytes.data(), bytes.data, bytes.size);
}
std::string text(const m::OtherMessage& message) {
  return {reinterpret_cast<const char*>(message.text.data()), message.size};
}
struct Radio {
  explicit Radio(std::uint32_t node = kMe) : networks(node, reaper::crypto::Key{7}) {}
  m::OtherNetworks networks;
  m::OtherMessage out{};
  bool hear(m::Net net, const char* frame, std::uint64_t now = 1000) {
    const auto bytes = hex(frame);
    return networks.receive(net, bytes.data, bytes.size, now, out);
  }
  bool hear(const m::OtherFrame& frame, std::uint64_t now = 1000) {
    return networks.receive(frame.net, frame.bytes.data(), frame.size, now, out);
  }
};
int send() {
  m::OtherFrame frame{};
  const std::string hello = "Hello from Reaper Mesh, across blocks \xe2\x9c\x93";
  CHECK(
      m::OtherNetworks::meshtastic_text(raw(hello.data()), hello.size(), kNode, 0x11223344, frame));
  CHECK(frame.net == m::Net::Meshtastic && same(frame, kMtText));
  CHECK(m::OtherNetworks::meshtastic_name("Trail Base", kNode, 0x55667788, frame));
  CHECK(same(frame, kMtName));
  const std::string core = "Hello from Reaper Mesh \xe2\x9c\x93";
  CHECK(m::OtherNetworks::meshcore_text(raw(core.data()), core.size(), "Trail Base", 1798650000,
                                        frame));
  CHECK(frame.net == m::Net::MeshCore && same(frame, kMcText));
  CHECK(!m::OtherNetworks::meshtastic_text(nullptr, 3, kNode, 1, frame));
  CHECK(!m::OtherNetworks::meshtastic_text(raw("a"), 0, kNode, 1, frame));
  CHECK(!m::OtherNetworks::meshtastic_text(raw("a"), 1, 0, 1, frame));
  CHECK(!m::OtherNetworks::meshcore_text(raw("a"), 0, "a", 1, frame));
  return 0;
}
int receive() {
  Radio radio;
  CHECK(radio.hear(m::Net::Meshtastic, kMtText));
  CHECK(text(radio.out) == "!a1b2c3d4: Hello from Reaper Mesh, across blocks \xe2\x9c\x93");
  CHECK(radio.out.sender == kNode && radio.out.id == 0x11223344);
  CHECK(!radio.hear(m::Net::Meshtastic, kMtText));   // A repeat.
  CHECK(!radio.hear(m::Net::Meshtastic, kMtOther));  // A name is not a message.
  CHECK(radio.hear(m::Net::Meshtastic, kMtRelayed));
  CHECK(text(radio.out) == "Hill  Top: With extras");  // A name's colon would end it early.
  CHECK(radio.hear(m::Net::MeshCore, kMcText));
  CHECK(text(radio.out) == "Trail Base: Hello from Reaper Mesh \xe2\x9c\x93");
  const auto sender = radio.out.sender;
  CHECK(sender && radio.hear(m::Net::MeshCore, kMcPath) && text(radio.out) == "Ann: hi there");
  CHECK(radio.out.sender != sender);
  auto longer = hex(kMcPath);  // The same message after another repeater.
  std::memmove(longer.data + 6, longer.data + 5, longer.size - 5);
  longer.data[1] = 4;
  CHECK(!radio.networks.receive(m::Net::MeshCore, longer.data, longer.size + 1, 1, radio.out));
  CHECK(radio.hear(m::Net::MeshCore, kMcTransport) && text(radio.out) == "Unknown: no name here");
  return 0;
}
int rejects() {
  // Every cut of a frame and every changed byte is refused or read safely.
  for (const auto net : {m::Net::Meshtastic, m::Net::MeshCore})
    for (const auto* frame : {kMtText, kMtOther, kMcText, kMcTransport}) {
      const auto whole = hex(frame);
      for (std::size_t size = 0; size < whole.size; ++size) {
        Radio radio;
        const auto heard = radio.networks.receive(net, whole.data, size, 1, radio.out);
        CHECK(!heard || (radio.out.size && radio.out.size <= radio.out.text.size()));
      }
      for (std::size_t i = 0; i < whole.size; ++i)
        for (unsigned bit = 0; bit < 8; ++bit) {
          auto changed = whole;
          changed.data[i] ^= 1u << bit;
          Radio radio;
          const auto heard = radio.networks.receive(net, changed.data, changed.size, 1, radio.out);
          CHECK(!heard || (radio.out.size && radio.out.size <= radio.out.text.size()));
        }
    }
  Radio radio;
  CHECK(!radio.networks.receive(m::Net::Meshtastic, nullptr, 40, 1, radio.out));
  CHECK(!radio.networks.receive(m::Net::Reaper, hex(kMtText).data, 60, 1, radio.out));
  auto other = hex(kMtText);
  other.data[13] = 0x09;  // Another channel.
  CHECK(!radio.networks.receive(m::Net::Meshtastic, other.data, other.size, 1, radio.out));
  other = hex(kMtText);
  other.data[0] = 1;  // To one node.
  CHECK(!radio.networks.receive(m::Net::Meshtastic, other.data, other.size, 1, radio.out));
  other = hex(kMcText);
  other.data[2] = 0x12;
  CHECK(!radio.networks.receive(m::Net::MeshCore, other.data, other.size, 1, radio.out));
  // This node's own number is not news, wherever it comes from.
  m::OtherFrame frame{};
  CHECK(m::OtherNetworks::meshtastic_text(raw("me"), 2, kMe, 5, frame) && !radio.hear(frame));
  // Bytes that are not text cannot reach an agent, and neither can control characters.
  CHECK(m::OtherNetworks::meshtastic_text(raw("a\x01\xff\xe2z"), 5, kNode, 6, frame));
  CHECK(radio.hear(frame) && text(radio.out) == "!a1b2c3d4: a???z");
  return 0;
}
int limits() {
  const std::string longest(1024, 'x');
  m::OtherFrame frame{};
  Radio radio;
  CHECK(m::OtherNetworks::meshtastic_text(raw(longest.data()), longest.size(), kNode, 1, frame));
  CHECK(frame.size <= m::kMaxOtherBytes && radio.hear(frame));
  CHECK(text(radio.out) == "!a1b2c3d4: " + std::string(197, 'x') + "\xe2\x80\xa6");
  const std::string name(64, 'n');
  CHECK(
      m::OtherNetworks::meshcore_text(raw(longest.data()), longest.size(), name.c_str(), 9, frame));
  CHECK(frame.size == 5 + 176 && radio.hear(frame));
  CHECK(text(radio.out) == std::string(32, 'n') + ": " + std::string(123, 'x') + "\xe2\x80\xa6");
  // Shortened between characters, never inside one.
  std::string wide;
  while (wide.size() < 300)
    wide += "\xf0\x9f\x98\x80";
  CHECK(m::OtherNetworks::meshtastic_text(raw(wide.data()), wide.size(), kNode, 2, frame));
  CHECK(radio.hear(frame) && text(radio.out).find('?') == std::string::npos);
  CHECK(m::OtherNetworks::meshcore_text(raw("hi"), 2, "", 9, frame) && radio.hear(frame));
  CHECK(text(radio.out) == "Reaper Mesh: hi");
  return 0;
}
int queue() {
  Radio sender(0x22222222), heard;
  CHECK(!sender.networks.next_tx(0));
  CHECK(sender.networks.send(raw("one"), 3, "Base", 1798650000, 1000));
  const auto* frame = sender.networks.next_tx(1000);
  CHECK(frame && frame->net == m::Net::MeshCore && heard.hear(*frame));
  CHECK(text(heard.out) == "Base: one");
  CHECK(!sender.hear(*frame));  // Its own, sent back by a repeater.
  sender.networks.complete_tx(false, 1000);
  CHECK(!sender.networks.next_tx(1100) && sender.networks.next_tx(1200) == frame);
  sender.networks.complete_tx(true, 1200);
  frame = sender.networks.next_tx(1200);  // Its name goes first, so the message shows it.
  CHECK(frame && frame->net == m::Net::Meshtastic && !heard.hear(*frame));
  sender.networks.complete_tx(true, 1300);
  frame = sender.networks.next_tx(1300);
  CHECK(frame && heard.hear(*frame) && text(heard.out) == "Base: one");
  const auto id = heard.out.id;
  sender.networks.complete_tx(true, 1400);
  CHECK(!sender.networks.next_tx(1400));
  CHECK(sender.networks.send(raw("one"), 3, "Base", 1798650001, 2000));
  sender.networks.complete_tx(true, 2000);
  frame = sender.networks.next_tx(2000);  // The name is not sent again for a while.
  CHECK(frame && heard.hear(*frame) && heard.out.id != id && text(heard.out) == "Base: one");
  // Three failures, or a minute, and a frame is given up.
  for (unsigned i = 0; i < 3; ++i) {
    CHECK(sender.networks.next_tx(2000 + i * 200));
    sender.networks.complete_tx(false, 2000 + i * 200);
  }
  CHECK(!sender.networks.next_tx(5000));
  for (unsigned i = 0; i < 3; ++i)
    CHECK(sender.networks.send(raw("two"), 3, "Base", 1798650002 + i, 6000));
  CHECK(!sender.networks.send(raw("two"), 3, "Base", 1798650009, 6000));  // Full.
  CHECK(sender.networks.next_tx(6000) && !sender.networks.next_tx(66000));
  CHECK(sender.networks.send(raw("two"), 3, "Base", 1798650010, 70000));
  sender.networks.clear();
  CHECK(!sender.networks.next_tx(70000));
  return 0;
}
int time_known() {
  // A node never told the time uses the latest it heard, moved on by its own clock.
  Radio radio, heard;
  CHECK(radio.hear(m::Net::MeshCore, kMcText, 10000));
  CHECK(radio.networks.send(raw("x"), 1, "Base", 0, 70000));
  m::OtherFrame expected{};
  CHECK(m::OtherNetworks::meshcore_text(raw("x"), 1, "Base", 1798650060, expected));
  const auto* frame = radio.networks.next_tx(70000);
  CHECK(frame && frame->size == expected.size && frame->bytes == expected.bytes);
  return 0;
}
int airtime() {
  // Worked out by hand from the LoRa formula.
  CHECK(m::airtime_us(40, m::kMeshtasticLongFast) == 559104);
  CHECK(m::airtime_us(53, m::kMeshCoreUs) == 254464);
  CHECK(m::airtime_us(255, m::kMeshCoreUs) && !m::airtime_us(256, m::kMeshCoreUs));
  return 0;
}
}  // namespace
int main(int argc, char** argv) {
  const std::string name = argc > 1 ? argv[1] : "";
  const int result = name == "send"      ? send()
                     : name == "receive" ? receive()
                     : name == "rejects" ? rejects()
                     : name == "limits"  ? limits()
                     : name == "queue"   ? queue()
                     : name == "clock"   ? time_known()
                     : name == "airtime" ? airtime()
                                         : 2;
  if (!result)
    std::cout << "ok " << name << '\n';
  return result;
}
