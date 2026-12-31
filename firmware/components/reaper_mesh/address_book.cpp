#include "reaper/address_book.hpp"
#include <cstring>
namespace reaper::mesh {
namespace {
void write(std::uint8_t* p, std::uint64_t value, unsigned size) {
  for (unsigned i = 0; i < size; ++i)
    p[i] = static_cast<std::uint8_t>(value >> (i * 8));
}
std::uint64_t read(const std::uint8_t* p, unsigned size) {
  std::uint64_t value = 0;
  for (unsigned i = 0; i < size; ++i)
    value |= std::uint64_t(p[i]) << (i * 8);
  return value;
}
bool labeled(const crypto::Key& key, const char* label, crypto::Key& out) {
  const crypto::Slice part{reinterpret_cast<const std::uint8_t*>(label), std::strlen(label)};
  return crypto::hmac_sha256(key.data(), key.size(), &part, 1, out);
}
bool address(const crypto::Key& find, const Nonce& nonce, std::uint8_t* out) {
  const crypto::Slice part{nonce.data(), nonce.size()};
  crypto::Key digest{};
  if (!crypto::hmac_sha256(find.data(), find.size(), &part, 1, digest))
    return false;
  std::memcpy(out, digest.data(), kHiddenAddressBytes);
  return true;
}
std::array<std::uint8_t, crypto::kCcmNonceBytes> ccm_nonce(const Nonce& nonce) {
  std::array<std::uint8_t, crypto::kCcmNonceBytes> out{};
  std::memcpy(out.data(), nonce.data(), nonce.size());
  return out;
}
// Marks a packet between two nodes whose original sender has the higher ID. Both know the two IDs,
// so this is all the header needs to name them.
constexpr std::uint8_t kFromHigher = 0x80;
using Plain = std::array<std::uint8_t, kHiddenChannelHeader + kFragmentBytes>;
}  // namespace
bool AddressBook::derive(Entry& entry, std::uint64_t name, const crypto::Key& key) {
  Entry next{};
  if (!labeled(key, "reaper-v3 find", next.find) || !labeled(key, "reaper-v3 header", next.seal))
    return false;
  next.name = name;
  crypto::wipe(&entry, sizeof(entry));
  entry = next;
  crypto::wipe(&next, sizeof(next));
  return true;
}
bool AddressBook::set_channel(std::uint32_t channel, const crypto::Key& key) {
  if (!channel || channel == ChannelSet::kNoChannel)
    return false;
  Entry* slot = nullptr;
  for (auto& entry : channels_)
    if (entry.name == channel) {
      slot = &entry;
      break;
    } else if (!entry.name && !slot) {
      slot = &entry;
    }
  return slot && derive(*slot, channel, key);
}
bool AddressBook::set_peer(std::uint64_t node, const crypto::Key& key) {
  if (!node || node == kBroadcast)
    return false;
  Entry* slot = nullptr;
  for (auto& entry : peers_) {
    if (entry.name == node) {
      slot = &entry;
      break;
    }
    if (!slot || (slot->name && (!entry.name || entry.used < slot->used)))
      slot = &entry;
  }
  if (!derive(*slot, node, key))
    return false;
  slot->used = ++clock_;
  return true;
}
void AddressBook::clear() {
  crypto::wipe(channels_.data(), sizeof(channels_));
  crypto::wipe(peers_.data(), sizeof(peers_));
  clock_ = 0;
}
bool AddressBook::has_channel(std::uint32_t channel) const {
  for (const auto& entry : channels_)
    if (channel && entry.name == channel)
      return true;
  return false;
}
const AddressBook::Entry* AddressBook::peer(std::uint64_t node) const {
  for (const auto& entry : peers_)
    if (node && entry.name == node)
      return &entry;
  return nullptr;
}
AddressBook::Entry* AddressBook::peer(std::uint64_t node) {
  return const_cast<Entry*>(static_cast<const AddressBook*>(this)->peer(node));
}
bool AddressBook::has_peer(std::uint64_t node) const {
  return peer(node) != nullptr;
}
bool AddressBook::route_key(std::uint64_t node, const Nonce& nonce, RouteKey& out) const {
  static constexpr char kLabel[] = "reaper-v3 route key";
  const auto* entry = peer(node);
  const crypto::Slice parts[]{{reinterpret_cast<const std::uint8_t*>(kLabel), sizeof(kLabel) - 1},
                              {nonce.data(), nonce.size()}};
  crypto::Key digest{};
  if (!entry || !crypto::hmac_sha256(entry->find.data(), entry->find.size(), parts, 2, digest))
    return false;
  std::memcpy(out.data(), digest.data(), out.size());
  return true;
}
bool AddressBook::seal(const Packet& p, std::uint64_t self, const Nonce& nonce, std::uint8_t* out,
                       std::size_t& size) {
  size = 0;
  Entry* entry = nullptr;
  if (p.channel) {
    for (auto& candidate : channels_)
      if (candidate.name == p.channel)
        entry = &candidate;
  } else {
    // An acknowledgment keeps the message's own sender and destination, so this radio is either.
    if (p.key.origin != self && p.destination != self)
      return false;
    entry = peer(p.key.origin == self ? p.destination : p.key.origin);
    if (entry)
      entry->used = ++clock_;
  }
  if (!p.hidden || !entry || p.size > kFragmentBytes)
    return false;
  Plain plain{};
  plain[0] = static_cast<std::uint8_t>(p.kind);
  if (!p.channel && p.key.origin > p.destination)
    plain[0] |= kFromHigher;
  plain[1] = static_cast<std::uint8_t>(p.count << 4 | p.index);
  write(plain.data() + 2, p.total, 2);
  write(plain.data() + 4, p.key.boot, 4);
  write(plain.data() + 8, p.key.sequence, 4);
  std::size_t header = kHiddenDirectHeader;
  if (p.channel) {
    write(plain.data() + header, p.key.origin, 8);
    header = kHiddenChannelHeader;
  }
  std::memcpy(plain.data() + header, p.bytes.data(), p.size);
  const std::size_t sealed = header + padded(p.size);
  out[0] = kHiddenKind;
  const auto iv = ccm_nonce(nonce);
  const bool ok =
      address(entry->find, nonce, out + 1) &&
      crypto::aes256_ccm_seal(entry->seal, iv.data(), out, kHiddenPrefix, plain.data(), sealed,
                              out + kHiddenPrefix, out + kHiddenPrefix + sealed);
  crypto::wipe(plain.data(), plain.size());
  if (ok)
    size = kHiddenPrefix + sealed + crypto::kCcmTagBytes;
  return ok;
}
bool AddressBook::try_open(const Entry& entry, bool channel, const std::uint8_t* hidden,
                           std::size_t size, std::uint64_t self, const Nonce& nonce, Packet& out) {
  const std::size_t header = channel ? kHiddenChannelHeader : kHiddenDirectHeader;
  if (!entry.name || size < kHiddenPrefix + header + crypto::kCcmTagBytes || size > kMaxHidden)
    return false;
  const std::size_t sealed = size - kHiddenPrefix - crypto::kCcmTagBytes, body = sealed - header;
  std::uint8_t expected[kHiddenAddressBytes]{};
  if (body % kHiddenPadBytes || body > kFragmentBytes || !address(entry.find, nonce, expected) ||
      !crypto::equal(expected, hidden + 1, sizeof(expected)))
    return false;
  Plain plain{};
  const auto iv = ccm_nonce(nonce);
  Packet p{};
  bool ok =
      crypto::aes256_ccm_open(entry.seal, iv.data(), hidden, kHiddenPrefix, hidden + kHiddenPrefix,
                              sealed, plain.data(), hidden + kHiddenPrefix + sealed);
  if (ok) {
    p.hidden = true;
    p.kind = static_cast<PacketKind>(plain[0] & 0x7f);
    p.count = plain[1] >> 4;
    p.index = plain[1] & 15;
    p.total = static_cast<std::uint16_t>(read(plain.data() + 2, 2));
    p.key.boot = static_cast<std::uint32_t>(read(plain.data() + 4, 4));
    p.key.sequence = static_cast<std::uint32_t>(read(plain.data() + 8, 4));
    if (channel) {
      p.channel = static_cast<std::uint32_t>(entry.name);
      p.key.origin = read(plain.data() + kHiddenDirectHeader, 8);
      p.destination = kBroadcast;
      ok = !(plain[0] & kFromHigher);
    } else {
      const bool from_self = (self > entry.name) == ((plain[0] & kFromHigher) != 0);
      p.key.origin = from_self ? self : entry.name;
      p.destination = from_self ? entry.name : self;
    }
    // The length on air is padded, so the real one comes from the message's own.
    const std::size_t offset = p.index * kFragmentBytes;
    const std::size_t left = p.total > offset ? p.total - offset : 0;
    p.size = static_cast<std::uint8_t>(left < kFragmentBytes ? left : kFragmentBytes);
    ok = ok && padded(p.size) == body;
    if (ok)
      std::memcpy(p.bytes.data(), plain.data() + header, p.size);
  }
  crypto::wipe(plain.data(), plain.size());
  if (ok)
    out = p;
  return ok;
}
bool AddressBook::open(const std::uint8_t* hidden, std::size_t size, std::uint64_t self,
                       const Nonce& nonce, Packet& out) {
  if (!hidden || size < kHiddenPrefix || hidden[0] != kHiddenKind)
    return false;
  for (const auto& entry : channels_)
    if (try_open(entry, true, hidden, size, self, nonce, out))
      return true;
  for (auto& entry : peers_)
    if (entry.name != self && try_open(entry, false, hidden, size, self, nonce, out)) {
      entry.used = ++clock_;
      return true;
    }
  return false;
}
}  // namespace reaper::mesh
