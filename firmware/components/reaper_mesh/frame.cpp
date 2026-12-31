#include "reaper/frame.hpp"
#include <cstring>
#include <limits>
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
bool labeled(const std::uint8_t* key, std::size_t key_size, const char* label, crypto::Key& out) {
  const crypto::Slice part{reinterpret_cast<const std::uint8_t*>(label), std::strlen(label)};
  return crypto::hmac_sha256(key, key_size, &part, 1, out);
}
using Clear = std::array<std::uint8_t, kFrameClearBytes>;
// What the tags cover: the clear bytes with current hops removed, so relays can change them.
Clear additional_data(const std::uint8_t* frame) {
  Clear clear{};
  std::memcpy(clear.data(), frame, clear.size());
  clear[kFrameHopsAt] &= 0x70;
  return clear;
}
std::array<std::uint8_t, crypto::kCcmNonceBytes> ccm_nonce(const std::uint8_t* frame,
                                                           std::uint16_t epoch) {
  std::array<std::uint8_t, crypto::kCcmNonceBytes> nonce{};
  std::memcpy(nonce.data(), frame + kFrameNonceAt, 8);
  write(nonce.data() + 8, epoch, 2);
  return nonce;
}
constexpr std::size_t kEpochAt = 10, kEpochBytes = 4;
// The epoch and two zero bytes, under a mask made from the cover key and the nonce.
bool epoch_mask(const crypto::Key& cover, const std::uint8_t* frame, crypto::Key& mask) {
  const crypto::Slice part{frame + kFrameNonceAt, 8};
  return crypto::hmac_sha256(cover.data(), cover.size(), &part, 1, mask);
}
bool relay_tag(const std::uint8_t* frame, std::size_t size, const crypto::Key& key,
               std::uint8_t* out) {
  const auto clear = additional_data(frame);
  const crypto::Slice parts[]{
      {clear.data(), clear.size()},
      {frame + kFrameClearBytes, size - kFrameClearBytes - kFrameRelayTagBytes}};
  crypto::Key digest{};
  if (!crypto::hmac_sha256(key.data(), key.size(), parts, 2, digest))
    return false;
  std::memcpy(out, digest.data(), kFrameRelayTagBytes);
  return true;
}
}  // namespace
namespace {
Nonce nonce_of(const std::uint8_t* frame) {
  Nonce nonce{};
  std::memcpy(nonce.data(), frame + kFrameNonceAt, nonce.size());
  return nonce;
}
// The first 3 bytes of an HMAC over a label and the frame's nonce, and never zero.
constexpr std::size_t kLabelBytes = 3;
bool short_mark(const std::uint8_t* key, std::size_t key_size, const char* label,
                const std::uint8_t* frame, std::uint32_t& out) {
  const crypto::Slice parts[]{{reinterpret_cast<const std::uint8_t*>(label), std::strlen(label)},
                              {frame + kFrameNonceAt, 8}};
  crypto::Key digest{};
  if (!crypto::hmac_sha256(key, key_size, parts, 2, digest))
    return false;
  const auto value = static_cast<std::uint32_t>(read(digest.data(), kLabelBytes));
  out = value ? value : 1;
  return true;
}
bool note_mask(const RelayKeys& relay, const std::uint8_t* frame, crypto::Key& mask) {
  static constexpr char kLabel[] = "reaper-v3 route note";
  const crypto::Slice parts[]{{reinterpret_cast<const std::uint8_t*>(kLabel), sizeof(kLabel) - 1},
                              {frame + kFrameNonceAt, 8}};
  return crypto::hmac_sha256(relay.tag.data(), relay.tag.size(), parts, 2, mask);
}
// The names of an ACK (D86) have a mask of their own, because the longest note is longer than one.
bool names_mask(const RelayKeys& relay, const std::uint8_t* frame, crypto::Key& mask) {
  static constexpr char kLabel[] = "reaper-v3 route names";
  const crypto::Slice parts[]{{reinterpret_cast<const std::uint8_t*>(kLabel), sizeof(kLabel) - 1},
                              {frame + kFrameNonceAt, 8}};
  return crypto::hmac_sha256(relay.tag.data(), relay.tag.size(), parts, 2, mask);
}
static_assert(kRouteNames * kLabelBytes <= sizeof(crypto::Key));
// Flags beside the kind in a note's first byte (D86), and where the names start.
constexpr std::uint8_t kAsks = 4, kNamed = 8;
constexpr std::size_t names_at(RouteKind kind) {
  return kind == RouteKind::Answer ? 12 : 4;
}
// Writes a note after the clear bytes, without touching the relay tag.
bool put_note(std::uint8_t* frame, const RelayKeys& relay, const RouteNote& note) {
  crypto::Key mask{}, names{};
  if (!note_mask(relay, frame, mask) || (note.named && !names_mask(relay, frame, names)))
    return false;
  std::uint8_t plain[kMaxRouteNoteBytes]{};
  plain[0] = static_cast<std::uint8_t>(static_cast<unsigned>(note.kind) | (note.ask ? kAsks : 0) |
                                       (note.named ? kNamed : 0) | note.relays << 4);
  write(plain + 1, note.label, kLabelBytes);
  if (note.kind == RouteKind::Answer)
    std::memcpy(plain + 1 + kLabelBytes, note.key.data(), note.key.size());
  if (note.named)
    for (std::size_t i = 0; i < note.names.size(); ++i)
      write(plain + names_at(note.kind) + i * kLabelBytes, note.names[i], kLabelBytes);
  const auto start = names_at(note.kind);
  for (std::size_t i = 0; i < route_note_bytes(note); ++i)
    frame[kFrameClearBytes + i] = plain[i] ^ (i < start ? mask[i] : names[i - start]);
  return true;
}
}  // namespace
bool read_route_note(const std::uint8_t* frame, std::size_t size, const RelayKeys& relay,
                     RouteNote& out) {
  crypto::Key mask{};
  if (!valid_frame_layout(frame, size) || frame[0] != kRoutedFrameByte ||
      !note_mask(relay, frame, mask))
    return false;
  std::uint8_t plain[names_at(RouteKind::Answer)]{};
  static_assert(kFrameClearBytes + sizeof(plain) <= kMinRoutedBytes);
  for (std::size_t i = 0; i < sizeof(plain); ++i)
    plain[i] = frame[kFrameClearBytes + i] ^ mask[i];
  const auto kind = static_cast<RouteKind>(plain[0] & 3);
  const std::uint8_t relays = plain[0] >> 4;
  RouteNote note{};
  note.kind = kind;
  note.ask = plain[0] & kAsks;
  note.named = plain[0] & kNamed;
  if (kind == RouteKind::None || (note.ask && (note.named || kind == RouteKind::Answer)) ||
      (note.named && kind == RouteKind::Learn))
    return false;
  // An answer, or anything with names, is always one length, because it carries an ACK.
  constexpr std::size_t kAckBytes = kMinRoutedBytes - 4;
  if (((kind == RouteKind::Answer || note.named) && size != kAckBytes + route_note_bytes(note)) ||
      (kind == RouteKind::Answer ? relays > kMaxHops : relays != 0))
    return false;
  note.label = static_cast<std::uint32_t>(read(plain + 1, kLabelBytes));
  note.relays = relays;
  if (kind == RouteKind::Answer)
    std::memcpy(note.key.data(), plain + 1 + kLabelBytes, note.key.size());
  if (note.named) {
    std::uint8_t names[kRouteNames * kLabelBytes]{};
    if (!names_mask(relay, frame, mask))
      return false;
    for (std::size_t i = 0; i < sizeof(names); ++i)
      names[i] = frame[kFrameClearBytes + names_at(kind) + i] ^ mask[i];
    for (std::size_t i = 0; i < note.names.size(); ++i)
      note.names[i] = static_cast<std::uint32_t>(read(names + i * kLabelBytes, kLabelBytes));
  }
  out = note;
  return true;
}
bool write_route_note(std::uint8_t* frame, std::size_t size, const RelayKeys& relay,
                      const RouteNote& note) {
  RouteNote old{};
  return read_route_note(frame, size, relay, old) && old.kind == note.kind && old.ask == note.ask &&
         old.named == note.named && put_note(frame, relay, note) &&
         relay_tag(frame, size, relay.tag, frame + size - kFrameRelayTagBytes);
}
bool follow_label(const RouteKey& key, const std::uint8_t* frame, std::uint32_t& label) {
  return short_mark(key.data(), key.size(), "reaper-v3 follow", frame, label);
}
bool path_key(const RouteKey& key, const std::uint8_t* frame, crypto::Key& out) {
  static constexpr char kLabel[] = "reaper-v3 route path";
  const crypto::Slice parts[]{{reinterpret_cast<const std::uint8_t*>(kLabel), sizeof(kLabel) - 1},
                              {frame + kFrameNonceAt, 8}};
  return crypto::hmac_sha256(key.data(), key.size(), parts, 2, out);
}
bool path_name(const crypto::Key& path, std::uint64_t node, std::uint32_t& name) {
  std::uint8_t id[8]{};
  write(id, node, sizeof(id));
  const crypto::Slice part{id, sizeof(id)};
  crypto::Key digest{};
  if (!crypto::hmac_sha256(path.data(), path.size(), &part, 1, digest))
    return false;
  const auto value = static_cast<std::uint32_t>(read(digest.data(), kLabelBytes));
  name = value ? value : 1;
  return true;
}
bool ratchet_chain(crypto::Key& chain) {
  crypto::Key next{};
  if (!labeled(chain.data(), chain.size(), "reaper-v3 ratchet", next))
    return false;
  chain = next;
  crypto::wipe(next.data(), next.size());
  return true;
}
bool previous_proof(const crypto::Key& proof, crypto::Key& previous) {
  return labeled(proof.data(), proof.size(), "reaper-v3 epoch proof", previous);
}
bool proof_reaches(const crypto::Key& proof, std::uint32_t steps, const crypto::Key& known) {
  crypto::Key walk = proof, next{};
  for (std::uint32_t i = 0; i < steps; ++i) {
    if (!previous_proof(walk, next))
      return false;
    walk = next;
  }
  return crypto::equal(walk.data(), known.data(), walk.size());
}
bool derive_relay_keys(const crypto::Key& relay_chain, RelayKeys& out) {
  return labeled(relay_chain.data(), relay_chain.size(), "reaper-v3 relay tag", out.tag);
}
bool write_epoch(const crypto::Key& cover, std::uint16_t epoch, std::uint8_t* frame) {
  crypto::Key mask{};
  if (!epoch_mask(cover, frame, mask))
    return false;
  std::uint8_t plain[kEpochBytes]{};
  write(plain, epoch, 2);
  for (std::size_t i = 0; i < kEpochBytes; ++i)
    frame[kEpochAt + i] = plain[i] ^ mask[i];
  return true;
}
bool read_epoch(const crypto::Key& cover, const std::uint8_t* frame, std::uint16_t& epoch) {
  crypto::Key mask{};
  if (!epoch_mask(cover, frame, mask))
    return false;
  std::uint8_t plain[kEpochBytes]{};
  for (std::size_t i = 0; i < kEpochBytes; ++i)
    plain[i] = frame[kEpochAt + i] ^ mask[i];
  epoch = static_cast<std::uint16_t>(read(plain, 2));
  return !(plain[2] | plain[3]);
}
bool derive_frame_key(const crypto::Key& team_chain, crypto::Key& out) {
  return labeled(team_chain.data(), team_chain.size(), "reaper-v3 frame", out);
}
bool open_mode_chains(crypto::Key& relay_chain, crypto::Key& team_chain, crypto::Key& cover) {
  static constexpr char kOpen[] = "reaper-v3 open";
  const auto* key = reinterpret_cast<const std::uint8_t*>(kOpen);
  return labeled(key, sizeof(kOpen) - 1, "relay", relay_chain) &&
         labeled(key, sizeof(kOpen) - 1, "team", team_chain) &&
         labeled(key, sizeof(kOpen) - 1, "cover", cover);
}
namespace {
// The clear bytes: version, hops, nonce and covered epoch.
bool start_frame(std::uint8_t first, std::uint8_t hops, const Nonce& nonce, std::uint16_t epoch,
                 const crypto::Key& cover, std::uint8_t* frame) {
  frame[0] = first;
  frame[kFrameHopsAt] = static_cast<std::uint8_t>(hops | hops << 4);
  std::memcpy(frame + kFrameNonceAt, nonce.data(), nonce.size());
  return write_epoch(cover, epoch, frame);
}
using Content = std::array<std::uint8_t, kFrameHeaderBytes + kFragmentBytes>;
static_assert(kMaxHidden <= sizeof(Content));
void write_open(const Packet& p, Content& plain) {
  plain[0] = static_cast<std::uint8_t>(p.kind);
  write(plain.data() + 1, p.channel, 4);
  write(plain.data() + 5, p.key.origin, 8);
  write(plain.data() + 13, p.destination, 8);
  write(plain.data() + 21, p.key.boot, 4);
  write(plain.data() + 25, p.key.sequence, 4);
  plain[29] = static_cast<std::uint8_t>(p.count << 4 | p.index);
  write(plain.data() + 30, p.total, 2);
  std::memcpy(plain.data() + kFrameHeaderBytes, p.bytes.data(), p.size);
}
bool read_open(const Content& plain, std::size_t size, Packet& p) {
  if (size < kFrameHeaderBytes)
    return false;
  p.kind = static_cast<PacketKind>(plain[0]);
  p.channel = static_cast<std::uint32_t>(read(plain.data() + 1, 4));
  p.key.origin = read(plain.data() + 5, 8);
  p.destination = read(plain.data() + 13, 8);
  p.key.boot = static_cast<std::uint32_t>(read(plain.data() + 21, 4));
  p.key.sequence = static_cast<std::uint32_t>(read(plain.data() + 25, 4));
  p.count = plain[29] >> 4;
  p.index = plain[29] & 15;
  p.total = static_cast<std::uint16_t>(read(plain.data() + 30, 2));
  p.size = static_cast<std::uint8_t>(size - kFrameHeaderBytes);
  std::memcpy(p.bytes.data(), plain.data() + kFrameHeaderBytes, p.size);
  return true;
}
}  // namespace
bool seal_frame(const Packet& p, const Nonce& nonce_bytes, const SendKeys& keys,
                AddressBook* addresses, std::uint64_t self, std::uint8_t* out, std::size_t capacity,
                std::size_t& size) {
  size = 0;
  if (!out || !valid_packet(p))
    return false;
  std::array<std::uint8_t, kMaxFrameBytes> frame{};
  Content plain{};
  std::size_t sealed = kFrameHeaderBytes + p.size;
  if (p.hidden) {
    if (!addresses || !addresses->seal(p, self, nonce_bytes, plain.data(), sealed))
      return false;
  } else {
    write_open(p, plain);
  }
  const std::size_t start = kFrameClearBytes + route_note_bytes(p.route);
  const std::size_t total = start + sealed + kFrameTeamTagBytes + kFrameRelayTagBytes;
  const bool routed = p.route.kind != RouteKind::None;
  bool ok = capacity >= total && total <= frame.size() &&
            start_frame(routed ? kRoutedFrameByte : kFrameByte, p.hops, nonce_bytes, keys.epoch,
                        keys.cover, frame.data()) &&
            (!routed || put_note(frame.data(), keys.relay, p.route));
  if (ok) {
    const auto clear = additional_data(frame.data());
    const auto nonce = ccm_nonce(frame.data(), keys.epoch);
    ok = crypto::aes256_ccm_seal(keys.frame, nonce.data(), clear.data(), clear.size(), plain.data(),
                                 sealed, frame.data() + start, frame.data() + start + sealed) &&
         relay_tag(frame.data(), total, keys.relay.tag, frame.data() + total - kFrameRelayTagBytes);
  }
  crypto::wipe(plain.data(), plain.size());
  if (!ok)
    return false;
  std::memcpy(out, frame.data(), total);
  size = total;
  return true;
}
bool seal_proof_frame(std::uint16_t epoch, const crypto::Key& proof, const Nonce& nonce,
                      std::uint8_t hops, const RelayKeys& relay, const crypto::Key& cover,
                      std::uint8_t* out, std::size_t capacity, std::size_t& size) {
  size = 0;
  if (!out || capacity < kProofFrameBytes || hops > kMaxHops)
    return false;
  std::array<std::uint8_t, kProofFrameBytes> frame{};
  if (!start_frame(kNetworkFrameByte, hops, nonce, epoch, cover, frame.data()))
    return false;
  frame[kFrameClearBytes] = kNetworkTypeProof;
  std::memcpy(frame.data() + kFrameClearBytes + 1, proof.data(), proof.size());
  if (!relay_tag(frame.data(), frame.size(), relay.tag,
                 frame.data() + frame.size() - kFrameRelayTagBytes))
    return false;
  std::memcpy(out, frame.data(), frame.size());
  size = frame.size();
  return true;
}
crypto::Key frame_proof(const std::uint8_t* frame) {
  crypto::Key proof{};
  std::memcpy(proof.data(), frame + kFrameClearBytes + 1, proof.size());
  return proof;
}
bool parse_route(const std::uint8_t* bytes, std::size_t size, FrameRoute& out) {
  if (!valid_frame_layout(bytes, size))
    return false;
  FrameRoute route{};
  route.hops = bytes[kFrameHopsAt] & 7;
  route.limit = (bytes[kFrameHopsAt] >> 4) & 7;
  std::memcpy(route.nonce.data(), bytes + kFrameNonceAt, route.nonce.size());
  out = route;
  return true;
}
bool verify_relay_tag(const std::uint8_t* bytes, std::size_t size, const RelayKeys& relay) {
  FrameRoute route{};
  if (!parse_route(bytes, size, route))
    return false;
  std::array<std::uint8_t, kFrameRelayTagBytes> expected{};
  return relay_tag(bytes, size, relay.tag, expected.data()) &&
         crypto::equal(bytes + size - kFrameRelayTagBytes, expected.data(), expected.size());
}
OpenResult open_frame(const std::uint8_t* bytes, std::size_t size, const crypto::Key& frame_key,
                      std::uint16_t epoch, AddressBook* addresses, std::uint64_t self, Packet& out,
                      const RouteNote& note) {
  FrameRoute route{};
  const bool routed = note.kind != RouteKind::None;
  if (!parse_route(bytes, size, route) || bytes[0] != (routed ? kRoutedFrameByte : kFrameByte))
    return OpenResult::Rejected;
  const std::size_t start = kFrameClearBytes + route_note_bytes(note);
  const std::size_t sealed = size - start - kFrameTeamTagBytes - kFrameRelayTagBytes;
  const auto clear = additional_data(bytes);
  const auto nonce = ccm_nonce(bytes, epoch);
  Content plain{};
  auto result = OpenResult::Rejected;
  if (crypto::aes256_ccm_open(frame_key, nonce.data(), clear.data(), clear.size(), bytes + start,
                              sealed, plain.data(), bytes + start + sealed)) {
    Packet p{};
    if (plain[0] == kHiddenKind) {
      if (!addresses || !addresses->open(plain.data(), sealed, self, route.nonce, p))
        result = OpenResult::Other;
      else
        result = OpenResult::Opened;
    } else if (routed) {
      result = OpenResult::Rejected;  // A route would tell whose message this open one is.
    } else if (!plain[0] || plain[0] > static_cast<std::uint8_t>(PacketKind::LinkTestReply)) {
      result = OpenResult::Other;
    } else if (read_open(plain, sealed, p)) {
      result = OpenResult::Opened;
    }
    if (result == OpenResult::Opened) {
      p.hops = route.hops;
      p.route = note;
      if (valid_packet(p))
        out = p;
      else
        result = OpenResult::Rejected;
    }
  }
  crypto::wipe(plain.data(), plain.size());
  return result;
}
bool decrement_hops(std::uint8_t* bytes, std::size_t size) {
  FrameRoute route{};
  if (!parse_route(bytes, size, route) || !route.hops)
    return false;
  --bytes[kFrameHopsAt];
  return true;
}
namespace {
// Walks this short cost nothing, and a whole look-ahead takes 16 seconds to earn back.
constexpr std::uint32_t kFreeSteps = 4, kBudgetPerSecond = 64;
}  // namespace
void FrameLink::seed(const crypto::Key& seed) {
  nonce_seed_ = seed;
  nonce_counter_ = 0;
  seeded_ = true;
}
void FrameLink::wipe_slot(EpochSlot& slot) {
  crypto::wipe(slot.chain.data(), slot.chain.size());
  crypto::wipe(slot.keys.tag.data(), slot.keys.tag.size());
  slot.used = false;
}
bool FrameLink::store(EpochSlot& slot, const crypto::Key& chain, std::uint16_t epoch) {
  RelayKeys keys{};
  if (!derive_relay_keys(chain, keys))
    return false;
  slot.chain = chain;
  slot.keys = keys;
  slot.epoch = epoch;
  slot.used = true;
  crypto::wipe(keys.tag.data(), keys.tag.size());
  return true;
}
// Starts from the nearest cached epoch at or below this one. The floor is always cached.
bool FrameLink::derive_into(EpochSlot& slot, std::uint16_t epoch) {
  const EpochSlot* base = nullptr;
  for (const auto& candidate : slots_)
    if (candidate.used && candidate.epoch <= epoch && (!base || candidate.epoch > base->epoch))
      base = &candidate;
  if (!base)
    return false;
  crypto::Key chain = base->chain;
  bool ok = true;
  for (std::uint32_t at = base->epoch; ok && at < epoch; ++at)
    ok = ratchet_chain(chain);
  ok = ok && store(slot, chain, epoch);
  crypto::wipe(chain.data(), chain.size());
  return ok;
}
bool FrameLink::spend(std::uint32_t steps, std::uint64_t now) {
  if (steps <= kFreeSteps)
    return true;
  if (now > budget_at_) {
    const auto earned = (now - budget_at_) * kBudgetPerSecond / 1000;
    if (earned) {
      budget_ = earned >= kEpochLookAhead - budget_ ? kEpochLookAhead
                                                    : budget_ + static_cast<std::uint32_t>(earned);
      budget_at_ = now;
    }
  }
  if (budget_ < steps)
    return false;
  budget_ -= steps;
  return true;
}
const RelayKeys* FrameLink::relay_keys(std::uint32_t epoch, bool budgeted, std::uint64_t now) {
  if (!relay_ready_ || epoch < floor_ || epoch > std::uint32_t(floor_) + window_)
    return nullptr;
  std::uint32_t nearest = floor_;
  for (auto& slot : slots_)
    if (slot.used) {
      if (slot.epoch == epoch)
        return &slot.keys;
      if (slot.epoch < epoch && slot.epoch > nearest)
        nearest = slot.epoch;
    }
  if (budgeted && !spend(epoch - nearest, now))
    return nullptr;
  auto& slot = slots_[kRecentSlot + next_recent_];
  next_recent_ = (next_recent_ + 1) % (kSlots - kRecentSlot);
  return derive_into(slot, static_cast<std::uint16_t>(epoch)) ? &slot.keys : nullptr;
}
bool FrameLink::set_chains(const crypto::Key& relay_chain, std::uint16_t floor,
                           const crypto::Key* team_chain, std::uint16_t team_epoch,
                           const crypto::Key& cover) {
  clear();
  cover_ = cover;
  window_ = kEpochLookAhead;
  floor_ = floor;
  if (!store(slots_[kFloorSlot], relay_chain, floor))
    return false;
  relay_ready_ = true;
  if (!team_chain)
    return true;
  if (team_epoch < floor || !derive_frame_key(*team_chain, frame_key_) ||
      !derive_into(slots_[kCurrentSlot], team_epoch))
    return false;
  team_chain_ = *team_chain;
  team_epoch_ = team_epoch;
  team_ready_ = true;
  return true;
}
bool FrameLink::set_floor(const crypto::Key& relay_chain, std::uint16_t floor) {
  if (!relay_ready_ || floor < floor_)
    return false;
  for (auto& slot : slots_)
    if (slot.used && slot.epoch < floor)
      wipe_slot(slot);
  floor_ = floor;
  return store(slots_[kFloorSlot], relay_chain, floor);
}
bool FrameLink::walk_team(std::uint16_t epoch, crypto::Key& chain, crypto::Key& frame,
                          crypto::Key& previous) const {
  chain = team_chain_;
  for (std::uint32_t at = team_epoch_; at + 1 < epoch; ++at)
    if (!ratchet_chain(chain))
      return false;
  return derive_frame_key(chain, previous) && ratchet_chain(chain) &&
         derive_frame_key(chain, frame);
}
void FrameLink::adopt_team(std::uint16_t epoch, const crypto::Key& chain, const crypto::Key& frame,
                           const crypto::Key& previous) {
  team_chain_ = chain;
  team_epoch_ = epoch;
  frame_key_ = frame;
  previous_key_ = previous;
  previous_ready_ = true;
  // Sealing reads this slot. A failure here leaves no way to send, rather than a wrong tag.
  if (!derive_into(slots_[kCurrentSlot], epoch))
    team_ready_ = false;
}
bool FrameLink::advance_team(std::uint16_t epoch) {
  if (!team_ready_ || epoch < team_epoch_)
    return false;
  if (epoch == team_epoch_)
    return true;
  crypto::Key chain{}, frame{}, previous{};
  const bool ok = walk_team(epoch, chain, frame, previous);
  if (ok)
    adopt_team(epoch, chain, frame, previous);
  crypto::wipe(chain.data(), chain.size());
  crypto::wipe(frame.data(), frame.size());
  crypto::wipe(previous.data(), previous.size());
  return ok && team_ready_;
}
void FrameLink::clear() {
  relay_ready_ = team_ready_ = previous_ready_ = false;
  window_ = floor_ = team_epoch_ = 0;
  crypto::wipe(cover_.data(), cover_.size());
  crypto::wipe(team_chain_.data(), team_chain_.size());
  crypto::wipe(frame_key_.data(), frame_key_.size());
  crypto::wipe(previous_key_.data(), previous_key_.size());
  for (auto& slot : slots_)
    wipe_slot(slot);
}
bool FrameLink::use_open_mode() {
  crypto::Key relay{}, team{}, cover{};
  bool ok = open_mode_chains(relay, team, cover) && set_chains(relay, 0, &team, 0, cover);
  window_ = 0;  // Published keys, so Open mode stays at epoch 0.
  crypto::wipe(relay.data(), relay.size());
  crypto::wipe(team.data(), team.size());
  return ok;
}
bool FrameLink::next_nonce(Nonce& nonce) {
  if (!seeded_ || nonce_counter_ == std::numeric_limits<std::uint64_t>::max())
    return false;
  std::array<std::uint8_t, 8> counter{};
  write(counter.data(), ++nonce_counter_, 8);
  const crypto::Slice part{counter.data(), counter.size()};
  crypto::Key digest{};
  if (!crypto::hmac_sha256(nonce_seed_.data(), nonce_seed_.size(), &part, 1, digest))
    return false;
  std::memcpy(nonce.data(), digest.data(), nonce.size());
  return true;
}
const RelayKeys* FrameLink::frame_keys(const std::uint8_t* frame) {
  std::uint16_t epoch = 0;
  return read_epoch(cover_, frame, epoch) ? relay_keys(epoch, false, 0) : nullptr;
}
bool FrameLink::route_note(const std::uint8_t* frame, std::size_t size, RouteNote& out) {
  if (!valid_frame_layout(frame, size) || frame[0] != kRoutedFrameByte)
    return false;
  const auto* relay = frame_keys(frame);
  return relay && read_route_note(frame, size, *relay, out);
}
bool FrameLink::replace_note(std::uint8_t* frame, std::size_t size, const RouteNote& note) {
  const auto* relay = valid_frame_layout(frame, size) ? frame_keys(frame) : nullptr;
  return relay && write_route_note(frame, size, *relay, note);
}
bool FrameLink::route_mark(const std::uint8_t* frame, std::uint32_t& mark) const {
  return seeded_ &&
         short_mark(nonce_seed_.data(), nonce_seed_.size(), "reaper-v3 route mark", frame, mark);
}
bool FrameLink::route_key(std::uint64_t node, const std::uint8_t* frame, RouteKey& out) const {
  return addresses_.route_key(node, nonce_of(frame), out);
}
bool FrameLink::seal(const Packet& packet, Frame& out) {
  out.size = 0;
  Nonce nonce{};
  if (!can_originate() || !slots_[kCurrentSlot].used || !next_nonce(nonce))
    return false;
  Packet p = packet;
  if (p.route.kind != RouteKind::None) {
    std::array<std::uint8_t, kFrameClearBytes> clear{};
    std::memcpy(clear.data() + kFrameNonceAt, nonce.data(), nonce.size());
    const auto peer = p.key.origin == self_ ? p.destination : p.key.origin;
    if (p.route.kind == RouteKind::Learn ? !route_mark(clear.data(), p.route.label)
        : p.route.kind == RouteKind::Follow
            ? !follow_label(p.route.key, clear.data(), p.route.label)
            : !addresses_.route_key(peer, nonce, p.route.key))
      return false;
  }
  SendKeys keys{slots_[kCurrentSlot].keys, frame_key_, cover_, team_epoch_};
  const bool ok =
      seal_frame(p, nonce, keys, &addresses_, self_, out.bytes.data(), out.bytes.size(), out.size);
  crypto::wipe(&keys, sizeof(keys));
  return ok;
}
bool FrameLink::seal_proof(std::uint16_t epoch, const crypto::Key& proof, std::uint8_t hops,
                           Frame& out) {
  out.size = 0;
  Nonce nonce{};
  const auto* relay = relay_keys(epoch, false, 0);
  if (!relay || !window_ || !next_nonce(nonce))
    return false;
  return seal_proof_frame(epoch, proof, nonce, hops, *relay, cover_, out.bytes.data(),
                          out.bytes.size(), out.size);
}
FrameResult FrameLink::receive(const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
                               Packet& out) {
  std::uint16_t epoch = 0;
  if (!valid_frame_layout(bytes, size) || !relay_ready_ || !read_epoch(cover_, bytes, epoch))
    return FrameResult::Rejected;
  const auto* relay = relay_keys(epoch, true, now);
  if (!relay || !verify_relay_tag(bytes, size, *relay))
    return FrameResult::Rejected;
  if (bytes[0] == kNetworkFrameByte)
    return window_ ? FrameResult::Proof : FrameResult::Rejected;
  RouteNote note{};
  if (bytes[0] == kRoutedFrameByte && !read_route_note(bytes, size, *relay, note))
    return FrameResult::Rejected;
  if (!team_ready_)
    return FrameResult::RelayOnly;
  const auto open = [&](const crypto::Key& key) {
    switch (open_frame(bytes, size, key, epoch, &addresses_, self_, out, note)) {
      case OpenResult::Opened:
        return FrameResult::Opened;
      case OpenResult::Other:
        return FrameResult::RelayOnly;
      default:
        return FrameResult::Rejected;
    }
  };
  if (epoch == team_epoch_)
    return open(frame_key_);
  if (epoch < team_epoch_)
    return previous_ready_ && epoch + 1u == team_epoch_ ? open(previous_key_)
                                                        : FrameResult::Rejected;
  // A newer epoch counts only once its team tag verifies, which a relay key alone cannot produce.
  if (!spend(epoch - team_epoch_, now))
    return FrameResult::Rejected;
  crypto::Key chain{}, frame{}, previous{};
  const auto result =
      walk_team(epoch, chain, frame, previous) ? open(frame) : FrameResult::Rejected;
  if (result != FrameResult::Rejected)
    adopt_team(epoch, chain, frame, previous);
  crypto::wipe(chain.data(), chain.size());
  crypto::wipe(frame.data(), frame.size());
  crypto::wipe(previous.data(), previous.size());
  return result;
}
}  // namespace reaper::mesh
