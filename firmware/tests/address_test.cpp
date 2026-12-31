// Hidden frames (D77): who can recognize them, what they show, and what forging one achieves.
#include "reaper/mesh.hpp"
#include <cstring>
#include <iostream>
#include <set>
#include <string>
#include <vector>
namespace m = reaper::mesh;
namespace c = reaper::crypto;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
namespace {
constexpr std::uint32_t kChannel = 0x1a2b3c4d;
constexpr std::uint64_t kAlice = 0x1111222233334444, kBob = 0x9999aaaabbbbcccc,
                        kCarol = 0x5555666677778888;
c::Key filled(std::uint8_t value) {
  c::Key key{};
  key.fill(value);
  return key;
}
m::ChannelSet joined() {
  m::ChannelSet set{};
  set.add(kChannel);
  return set;
}
struct Node : m::Mesh {
  explicit Node(std::uint64_t id, bool relay = false) : m::Mesh(id, relay, joined()) {
    static std::uint8_t next = 100;
    link().seed(filled(next++));
    if (!link().use_open_mode())
      std::abort();
  }
  m::AddressBook& book() { return link().addresses(); }
};
using Bytes = std::vector<std::uint8_t>;
bool take(m::Mesh& node, std::uint64_t now, Bytes& bytes) {
  m::Frame frame{};
  if (!node.next_tx(now, frame))
    return false;
  bytes.assign(frame.bytes.begin(), frame.bytes.begin() + frame.size);
  node.complete_tx(true, now);
  return true;
}
unsigned completed(const m::Mesh& node) {
  unsigned n = 0;
  for (const auto& r : node.incoming())
    n += r.used && r.complete;
  return n;
}
m::MessageKey key(std::uint64_t origin, std::uint32_t sequence = 1, std::uint32_t boot = 42) {
  m::MessageKey k{};
  k.origin = origin;
  k.boot = boot;
  k.sequence = sequence;
  return k;
}
// Everything a stranger in Open mode can read: the whole frame below its published network key.
Bytes stranger_view(const Bytes& frame) {
  c::Key relay{}, team{}, cover{}, frame_key{};
  m::open_mode_chains(relay, team, cover);
  m::derive_frame_key(team, frame_key);
  std::array<std::uint8_t, c::kCcmNonceBytes> nonce{};
  std::memcpy(nonce.data(), frame.data() + m::kFrameNonceAt, 8);
  auto clear = Bytes(frame.begin(), frame.begin() + m::kFrameClearBytes);
  clear[m::kFrameHopsAt] &= 0x70;
  // A private message's note about routes comes first.
  m::RouteNote note;
  if (frame[0] == m::kRoutedFrameByte)
    note.kind = m::RouteKind::Learn;
  const std::size_t start = m::kFrameClearBytes + m::route_note_bytes(note);
  const auto sealed = frame.size() - start - 12;
  Bytes plain(sealed);
  if (!c::aes256_ccm_open(frame_key, nonce.data(), clear.data(), clear.size(), frame.data() + start,
                          sealed, plain.data(), frame.data() + start + sealed))
    std::abort();
  return plain;
}
bool contains(const Bytes& bytes, std::uint64_t value, unsigned size) {
  std::uint8_t wanted[8]{};
  for (unsigned i = 0; i < size; ++i)
    wanted[i] = static_cast<std::uint8_t>(value >> (8 * i));
  for (std::size_t i = 0; i + size <= bytes.size(); ++i)
    if (!std::memcmp(bytes.data() + i, wanted, size))
      return true;
  return false;
}
}  // namespace
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  const std::uint8_t text[] = "a sealed message from an app";
  const auto pair = filled(0x31), other = filled(0x32), channel = filled(0x33);
  Node alice(kAlice), bob(kBob), carol(kCarol), relay(7, true);
  CHECK(alice.book().set_peer(kBob, pair) && bob.book().set_peer(kAlice, pair));
  CHECK(alice.book().set_channel(kChannel, channel) && bob.book().set_channel(kChannel, channel));
  CHECK(carol.book().set_peer(kBob, other) && bob.book().set_peer(kCarol, other));
  Bytes frame, answer;
  if (scenario == "direct") {
    // Both ways, since which ID is higher decides how the header names them.
    for (auto [from, to] : {std::pair<Node*, Node*>{&alice, &bob}, {&bob, &alice}}) {
      const auto me = from == &alice ? kAlice : kBob, them = from == &alice ? kBob : kAlice;
      CHECK(from->enqueue(key(me), them, 0, text, sizeof(text), 0, false));
      CHECK(take(*from, 0, frame));
      // Four bytes more than its ordinary form, for the note that learns or follows a route.
      CHECK(frame.size() == 53 + 32);
      CHECK(to->receive(frame.data(), frame.size(), 1) && completed(*to) == 1);
      for (std::size_t i = 0; i < to->incoming().size(); ++i) {
        const auto& got = to->incoming()[i];
        if (!got.used)
          continue;
        CHECK(got.hidden && got.key == key(me) && got.destination == them && !got.channel &&
              got.size == sizeof(text) && !std::memcmp(got.bytes.data(), text, sizeof(text)));
        to->release(i);
      }
      CHECK(take(*to, 500, answer) && answer.size() == 61);
      CHECK(from->receive(answer.data(), answer.size(), 501));
      CHECK(from->outgoing()[0].state == m::SendState::Acknowledged);
    }
    // The longest message still fits, piece by piece.
    Bytes whole(1024, 'x');
    CHECK(alice.enqueue(key(kAlice, 2), kBob, 0, whole.data(), whole.size(), 1000, false));
    for (std::uint64_t now = 1000; now < 9000 && !completed(bob); now += 5)
      if (take(alice, now, frame)) {
        CHECK(frame.size() <= m::kMaxFrameBytes);
        bob.receive(frame.data(), frame.size(), now);
      }
    CHECK(completed(bob) == 1);
  } else if (scenario == "channel") {
    CHECK(alice.enqueue(key(kAlice), m::kBroadcast, kChannel, text, sizeof(text), 0, false));
    CHECK(take(alice, 0, frame) && frame.size() == 57 + 32);
    CHECK(bob.receive(frame.data(), frame.size(), 1) && completed(bob) == 1);
    const auto& got = bob.incoming()[0];
    CHECK(got.hidden && got.key == key(kAlice) && got.channel == kChannel &&
          got.destination == m::kBroadcast && got.size == sizeof(text));
    // A radio without the channel's address key takes nothing in, whatever its channel list says.
    CHECK(!completed(carol));
    carol.receive(frame.data(), frame.size(), 1);
    CHECK(!completed(carol));
    // Without the key nothing can be sent on it either.
    CHECK(!carol.enqueue(key(kCarol), m::kBroadcast, kChannel, text, sizeof(text), 0));
  } else if (scenario == "hidden") {
    // In Open mode a stranger can open the outer layer. Nothing in it says who, where or how long,
    // and no two frames share an address.
    std::set<Bytes> addresses;
    for (std::uint32_t sequence = 1; sequence <= 8; ++sequence) {
      const bool direct = sequence % 2;
      CHECK(alice.enqueue(key(kAlice, sequence), direct ? kBob : m::kBroadcast,
                          direct ? 0 : kChannel, text, sizeof(text) - sequence, sequence, false));
      CHECK(take(alice, sequence, frame));
      const auto seen = stranger_view(frame);
      CHECK(seen[0] == m::kHiddenKind);
      CHECK(!contains(seen, kAlice, 8) && !contains(seen, kBob, 8) &&
            !contains(seen, kChannel, 4) && !contains(frame, kAlice, 8));
      // Lengths from 21 to 28 all look like 32.
      CHECK(frame.size() == (direct ? 53u : 57u) + 32);
      addresses.insert(Bytes(seen.begin() + 1, seen.begin() + 3));
      alice.quiesce();
    }
    CHECK(addresses.size() == 8);
    // The covered epoch is the same number each time and never looks it.
    Bytes again;
    CHECK(alice.enqueue(key(kAlice, 9), kBob, 0, text, 5, 100, false) && take(alice, 100, again));
    CHECK(std::memcmp(again.data() + 10, frame.data() + 10, 4) != 0);
  } else if (scenario == "forged") {
    // A stranger with the published keys tries to stand in for Bob.
    m::FrameLink stranger;
    stranger.seed(filled(1));
    CHECK(stranger.use_open_mode());
    stranger.self(kBob);
    const auto forge = [&](const m::Packet& p) {
      m::Frame out{};
      if (!stranger.seal(p, out))
        std::abort();
      return out;
    };
    CHECK(alice.enqueue(key(kAlice), kBob, 0, text, sizeof(text), 0, false));
    CHECK(take(alice, 0, frame));
    m::Packet ack{};
    ack.kind = m::PacketKind::Ack;
    ack.key = key(kAlice);
    ack.destination = kBob;
    auto fake = forge(ack);
    CHECK(!alice.receive(fake.bytes.data(), fake.size, 1));
    CHECK(alice.outgoing()[0].state == m::SendState::Transmitted);
    // Guessing the address key fails too.
    CHECK(stranger.addresses().set_peer(kAlice, filled(0x99)));
    ack.hidden = true;
    fake = forge(ack);
    alice.receive(fake.bytes.data(), fake.size, 2);
    CHECK(alice.outgoing()[0].state == m::SendState::Transmitted);
    // A false piece of a long message can't spoil the real one, and an open copy of its numbers
    // doesn't take its place.
    Bytes whole(320, 'x');
    CHECK(alice.enqueue(key(kAlice, 2), kBob, 0, whole.data(), whole.size(), 10, false));
    CHECK(take(alice, 10, frame));
    CHECK(bob.receive(frame.data(), frame.size(), 11));
    m::Packet piece{};
    piece.key = key(kAlice, 2);
    piece.destination = kBob;
    piece.count = 2;
    piece.index = 1;
    piece.total = 320;
    piece.size = 160;
    piece.bytes.fill('z');
    fake = forge(piece);
    bob.receive(fake.bytes.data(), fake.size, 12);
    CHECK(take(alice, 3000, frame));
    CHECK(bob.receive(frame.data(), frame.size(), 3001));
    unsigned real = 0;
    for (const auto& r : bob.incoming())
      real += r.used && r.complete && r.hidden && r.bytes[200] == 'x';
    CHECK(real == 1);
    // Every changed bit of a hidden frame is refused by the people it is for.
    CHECK(alice.enqueue(key(kAlice, 3), kBob, 0, text, sizeof(text), 5000, false));
    alice.quiesce();
    m::Nonce nonce{1, 2, 3, 4, 5, 6, 7, 8};
    m::Packet p{}, out{};
    p.key = key(kAlice, 4);
    p.destination = kBob;
    p.count = 1;
    p.total = p.size = 5;
    p.hidden = true;
    std::array<std::uint8_t, m::kMaxHidden> hidden{};
    std::size_t size = 0;
    CHECK(alice.book().seal(p, kAlice, nonce, hidden.data(), size));
    CHECK(bob.book().open(hidden.data(), size, kBob, nonce, out) && out.key == p.key);
    for (std::size_t bit = 0; bit < size * 8; ++bit) {
      auto changed = hidden;
      changed[bit / 8] ^= static_cast<std::uint8_t>(1u << (bit % 8));
      CHECK(!bob.book().open(changed.data(), size, kBob, nonce, out));
    }
    for (std::size_t shorter = 0; shorter < size; ++shorter)
      CHECK(!bob.book().open(hidden.data(), shorter, kBob, nonce, out));
    nonce[0] ^= 1;
    CHECK(!bob.book().open(hidden.data(), size, kBob, nonce, out));
  } else if (scenario == "replay") {
    // Recordings of hidden messages are refused in Open mode too, long after the frame list and the
    // list of finished messages have moved on.
    std::vector<Bytes> recorded;
    for (std::uint32_t sequence = 1; sequence <= 4; ++sequence) {
      const bool direct = sequence % 2;
      CHECK(alice.enqueue(key(kAlice, sequence), direct ? kBob : m::kBroadcast,
                          direct ? 0 : kChannel, text, sizeof(text), 0, false));
      CHECK(take(alice, sequence, frame) && bob.receive(frame.data(), frame.size(), sequence));
      recorded.push_back(frame);
      for (std::size_t i = 0; i < bob.incoming().size(); ++i)
        bob.release(i);
      alice.quiesce();
    }
    m::FrameLink noise;
    noise.seed(filled(1));
    CHECK(noise.use_open_mode());
    for (std::uint32_t i = 1; i <= 1100; ++i) {
      m::Packet p{};
      p.kind = m::PacketKind::Discover;
      p.key = key(0x77, i);
      p.destination = m::kBroadcast;
      p.count = 1;
      p.size = p.total = 2;
      p.bytes[0] = 1;
      m::Frame out{};
      CHECK(noise.seal(p, out));
      m::Packet control{};
      CHECK(bob.receive(out.bytes.data(), out.size, 1000000 + i, control) == m::Received::Control);
    }
    while (take(bob, 2000000, frame)) {
    }
    for (const auto& old : recorded)
      CHECK(!bob.receive(old.data(), old.size(), 3600000));
    CHECK(!completed(bob) && !take(bob, 3700000, frame));
  } else if (scenario == "relay") {
    // A radio that knows neither person passes the frame on unread, once.
    CHECK(alice.enqueue(key(kAlice), kBob, 0, text, sizeof(text), 0, false));
    CHECK(take(alice, 0, frame));
    CHECK(relay.receive(frame.data(), frame.size(), 1) && !completed(relay));
    Bytes passed;
    CHECK(take(relay, 500, passed) && passed.size() == frame.size());
    CHECK(bob.receive(passed.data(), passed.size(), 501) && completed(bob) == 1);
    relay.receive(frame.data(), frame.size(), 600);
    CHECK(!take(relay, 1200, passed));
  } else if (scenario == "unknown") {
    // A kind from newer firmware is passed on by a relay, and taken in by nobody.
    c::Key relay_chain{}, team{}, cover{}, frame_key{};
    CHECK(m::open_mode_chains(relay_chain, team, cover) && m::derive_frame_key(team, frame_key));
    m::RelayKeys tags{};
    CHECK(m::derive_relay_keys(relay_chain, tags));
    for (std::uint8_t kind : {0, 9, 200}) {
      Bytes made(14 + 40 + 12);
      made[0] = m::kFrameByte;
      made[m::kFrameHopsAt] = 0x33;
      made[m::kFrameNonceAt] = kind;
      made[m::kFrameNonceAt + 1] = 1;
      CHECK(m::write_epoch(cover, 0, made.data()));
      Bytes plain(40, kind);
      auto clear = Bytes(made.begin(), made.begin() + 14);
      clear[m::kFrameHopsAt] &= 0x70;
      std::array<std::uint8_t, c::kCcmNonceBytes> nonce{};
      std::memcpy(nonce.data(), made.data() + m::kFrameNonceAt, 8);
      CHECK(c::aes256_ccm_seal(frame_key, nonce.data(), clear.data(), 14, plain.data(), 40,
                               made.data() + 14, made.data() + 54));
      const c::Slice parts[]{{clear.data(), 14}, {made.data() + 14, 48}};
      c::Key tag{};
      CHECK(c::hmac_sha256(tags.tag.data(), 32, parts, 2, tag));
      std::memcpy(made.data() + 62, tag.data(), 4);
      CHECK(bob.receive(made.data(), made.size(), 1) && !completed(bob) && !take(bob, 900, frame));
      CHECK(relay.receive(made.data(), made.size(), 1) && take(relay, 900, frame));
      CHECK(frame.size() == made.size() && frame[m::kFrameHopsAt] == 0x32);
    }
  } else if (scenario == "capacity") {
    m::AddressBook book;
    for (std::uint32_t i = 1; i <= m::AddressBook::kChannels; ++i)
      CHECK(book.set_channel(i, channel));
    CHECK(!book.set_channel(99, channel) && book.set_channel(3, other));
    CHECK(!book.set_channel(0, channel) && !book.set_peer(0, pair) &&
          !book.set_peer(m::kBroadcast, pair));
    for (std::uint64_t i = 1; i <= m::AddressBook::kPeers; ++i)
      CHECK(book.set_peer(i, pair));
    // Using someone keeps them. The one unused longest makes room.
    m::Packet p{};
    p.key = key(kAlice);
    p.destination = 1;
    p.count = 1;
    p.total = p.size = 1;
    p.hidden = true;
    std::array<std::uint8_t, m::kMaxHidden> hidden{};
    std::size_t size = 0;
    CHECK(book.seal(p, kAlice, {}, hidden.data(), size));
    CHECK(book.set_peer(1000, pair));
    CHECK(book.has_peer(1) && !book.has_peer(2) && book.has_peer(1000) &&
          book.peers() == m::AddressBook::kPeers);
    book.clear();
    CHECK(!book.peers() && !book.channels() && !book.has_peer(1) && !book.has_channel(1));
  } else if (scenario == "firstcontact") {
    // Before two people have each other's keys, only a message its app marks as open can go.
    CHECK(!alice.enqueue(key(kAlice), kCarol, 0, text, sizeof(text), 0, false));
    CHECK(alice.enqueue(key(kAlice, 2), kCarol, 0, text, sizeof(text), 0, true));
    CHECK(take(alice, 0, frame) && carol.receive(frame.data(), frame.size(), 1));
    CHECK(completed(carol) == 1 && !carol.incoming()[0].hidden);
    // Someone known who lost their keys can only read an open one, so the app may still ask for it.
    CHECK(alice.enqueue(key(kAlice, 3), kBob, 0, text, sizeof(text), 0, true));
    CHECK(take(alice, 1, frame) && stranger_view(frame)[0] == 1);
    CHECK(bob.receive(frame.data(), frame.size(), 2) && completed(bob) == 1);
    CHECK(alice.enqueue(key(kAlice, 4), kBob, 0, text, sizeof(text), 0, false));
    CHECK(take(alice, 1, frame) && stranger_view(frame)[0] == m::kHiddenKind);
  } else {
    return 2;
  }
  std::cout << "ok " << scenario << '\n';
  return 0;
}
