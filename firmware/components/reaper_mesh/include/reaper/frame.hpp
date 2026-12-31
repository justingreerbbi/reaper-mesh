#pragma once
#include "reaper/address_book.hpp"
#include "reaper/crypto.hpp"
#include "reaper/radio_packet.hpp"
// Radio version 3 (D50, D77): docs/reference/radio-protocol.md. Portable and heap-free. A radio
// holding only the relay key can check and forward a frame, but cannot read it or originate one.
namespace reaper::mesh {
inline constexpr std::size_t kFrameClearBytes = 14, kFrameHeaderBytes = 32, kFrameTeamTagBytes = 8,
                             kFrameRelayTagBytes = 4,
                             kFrameOverheadBytes = kFrameClearBytes + kFrameHeaderBytes +
                                                   kFrameTeamTagBytes + kFrameRelayTagBytes,
                             kMaxFrameBytes = kFrameOverheadBytes + kFragmentBytes;
static_assert(kFrameOverheadBytes == kMinPacketBytes && kMaxFrameBytes == kMaxPacketBytes);
// How far ahead of its floor a radio can follow, in epochs (D52). It also bounds proof checks.
inline constexpr std::uint32_t kEpochLookAhead = 1024;
struct RelayKeys {
  crypto::Key tag{};
};
struct FrameRoute {
  std::uint8_t hops = 0, limit = 0;
  std::array<std::uint8_t, 8> nonce{};
};
struct Frame {
  std::array<std::uint8_t, kMaxFrameBytes> bytes{};
  std::size_t size = 0;
};
bool ratchet_chain(crypto::Key& chain);
// One step down the proof chain: the proof for epoch e gives the proof for epoch e - 1.
bool previous_proof(const crypto::Key& proof, crypto::Key& previous);
// Whether hashing `proof` this many times arrives at `known`. Takes up to kEpochLookAhead steps.
bool proof_reaches(const crypto::Key& proof, std::uint32_t steps, const crypto::Key& known);
bool derive_relay_keys(const crypto::Key& relay_chain, RelayKeys& out);
// The epoch travels under the cover key, which every radio of a network holds and which never
// changes. Outsiders see random bytes, so they can't count a team's days or follow it across them.
// Reading it is also the quick test for another network's frame.
bool write_epoch(const crypto::Key& cover, std::uint16_t epoch, std::uint8_t* frame);
bool read_epoch(const crypto::Key& cover, const std::uint8_t* frame, std::uint16_t& epoch);
bool derive_frame_key(const crypto::Key& team_chain, crypto::Key& out);
// Published chains for Open mode, which provide no secrecy.
bool open_mode_chains(crypto::Key& relay_chain, crypto::Key& team_chain, crypto::Key& cover);
struct SendKeys {
  RelayKeys relay{};
  crypto::Key frame{}, cover{};
  std::uint16_t epoch = 0;
};
// A frame's route note (D85) is under a mask from the relay tag key, so only this network's radios
// can read and replace it. False unless the frame has one. Check the relay tag first.
bool read_route_note(const std::uint8_t*, std::size_t, const RelayKeys&, RouteNote& out);
// Puts another note of the same length in its place, with a new relay tag.
bool write_route_note(std::uint8_t*, std::size_t, const RelayKeys&, const RouteNote&);
// What a Follow label must be for a route's key and this frame.
bool follow_label(const RouteKey&, const std::uint8_t* frame, std::uint32_t& label);
// How a radio signs an ACK that asks for it (D86). The path key belongs to one frame, and only
// radios that hold the route's key can make it. A name is 3 bytes from that key and the radio's
// node ID, so it says something only to someone who already knows the ID.
bool path_key(const RouteKey&, const std::uint8_t* frame, crypto::Key& out);
bool path_name(const crypto::Key& path, std::uint64_t node, std::uint32_t& name);
// The packet's hops set both the remaining hops and the authenticated hop limit. A hidden packet
// needs the address book and this radio's own node ID.
bool seal_frame(const Packet&, const Nonce&, const SendKeys&, AddressBook*, std::uint64_t self,
                std::uint8_t* out, std::size_t capacity, std::size_t& size);
bool seal_proof_frame(std::uint16_t epoch, const crypto::Key& proof, const Nonce& nonce,
                      std::uint8_t hops, const RelayKeys&, const crypto::Key& cover,
                      std::uint8_t* out, std::size_t capacity, std::size_t& size);
// The proof a valid-layout proof frame carries. Authenticate the frame first.
crypto::Key frame_proof(const std::uint8_t* frame);
// Layout checks only, before any cryptography. The result is unauthenticated.
bool parse_route(const std::uint8_t*, std::size_t, FrameRoute&);
bool verify_relay_tag(const std::uint8_t*, std::size_t, const RelayKeys&);
// Rejected: not authentic, or not a valid packet. Opened: `out` holds it. Other: authentic, but for
// someone else or of a kind this firmware doesn't know, so it can only be passed on.
enum class OpenResult { Rejected, Opened, Other };
OpenResult open_frame(const std::uint8_t*, std::size_t, const crypto::Key& frame_key,
                      std::uint16_t epoch, AddressBook*, std::uint64_t self, Packet& out,
                      const RouteNote& note = {});
// The relay tag and team tag exclude current hops, so both stay valid.
bool decrement_hops(std::uint8_t*, std::size_t);
// Proof: a valid epoch proof frame, which the caller checks against the proof it holds.
enum class FrameResult { Rejected, RelayOnly, Opened, Proof };
inline constexpr crypto::Key kNoCover{};
// The keys this radio holds, and its source of frame nonces. Follows epochs without any stored
// state changing: only a proof moves the floor, and the Network that owns flash decides that (D52).
class FrameLink {
 public:
  // Needs true entropy from boot. Nonces are HMAC(seed, counter), so they do not depend on the
  // hardware random generator's state later, while the radios are running.
  void seed(const crypto::Key&);
  // This radio's own node ID, which hidden packets need.
  void self(std::uint64_t node) { self_ = node; }
  // The channels and people this radio can recognize. They outlast a change of network.
  AddressBook& addresses() { return addresses_; }
  const AddressBook& addresses() const { return addresses_; }
  // The relay chain at the floor, and the team chain at its own epoch, which is at or above it.
  bool set_chains(const crypto::Key& relay_chain, std::uint16_t floor,
                  const crypto::Key* team_chain, std::uint16_t team_epoch,
                  const crypto::Key& cover = kNoCover);
  bool set_chains(const crypto::Key& relay_chain, const crypto::Key* team_chain,
                  std::uint16_t epoch) {
    return set_chains(relay_chain, epoch, team_chain, epoch);
  }
  // A proof moved the floor. Keys below it are gone from here on.
  bool set_floor(const crypto::Key& relay_chain, std::uint16_t floor);
  // Moves the team chain forward by ratcheting it. Never moves it back.
  bool advance_team(std::uint16_t epoch);
  bool use_open_mode();
  // Holds no keys: everything is rejected and nothing can be sent.
  void clear();
  bool can_originate() const { return seeded_ && relay_ready_ && team_ready_; }
  // Refuses unless this radio holds the team key and, for a hidden packet, its address key.
  // A note's label and key are filled in here where they depend on the frame: a Learn's label, an
  // Answer's key, and a Follow's label from the route key it is given.
  bool seal(const Packet&, Frame&);
  // For a frame `receive` has accepted.
  bool route_note(const std::uint8_t*, std::size_t, RouteNote& out);
  bool replace_note(std::uint8_t*, std::size_t, const RouteNote&);
  // This radio's own mark on one frame. It means nothing to anyone else, and never repeats.
  bool route_mark(const std::uint8_t* frame, std::uint32_t& mark) const;
  // The key an Answer to or from `node` must carry.
  bool route_key(std::uint64_t node, const std::uint8_t* frame, RouteKey& out) const;
  // Needs only the relay key, for a proof this radio's agent has already had accepted.
  bool seal_proof(std::uint16_t epoch, const crypto::Key& proof, std::uint8_t hops, Frame&);
  // Rejected: not this team's, or a relay-key forgery. RelayOnly: valid, and this radio cannot read
  // it, because it holds no team key or the frame is for someone else. Opened: `out` holds the
  // packet, and a valid team tag from a newer epoch has moved this radio to it. Proof: valid epoch
  // proof frame.
  FrameResult receive(const std::uint8_t*, std::size_t, std::uint64_t now, Packet& out);
  FrameResult receive(const std::uint8_t* bytes, std::size_t size, Packet& out) {
    return receive(bytes, size, 0, out);
  }
  // Bounds hashing that unauthenticated frames can cause. Short walks are free, so honest traffic
  // across an advance is never held up, and the rest draws on a budget that refills with time.
  bool spend(std::uint32_t steps, std::uint64_t now);
  // The epoch of a frame `receive` has accepted.
  bool epoch_of(const std::uint8_t* frame, std::uint16_t& epoch) const {
    return read_epoch(cover_, frame, epoch);
  }
  bool team_ready() const { return team_ready_; }
  // Whether only holders of a team's keys can make the frames this radio accepts. Open mode's keys
  // are published, so there a frame proves nothing about its sender.
  bool sealed() const { return window_ != 0; }
  std::uint16_t floor() const { return floor_; }
  std::uint16_t team_epoch() const { return team_epoch_; }
  const crypto::Key& team_chain() const { return team_chain_; }

 private:
  struct EpochSlot {
    bool used = false;
    std::uint16_t epoch = 0;
    crypto::Key chain{};
    RelayKeys keys{};
  };
  // The floor and this radio's sending epoch stay put. Two more hold whatever was recently valid,
  // so a thief's frames cannot push honest epochs out of the cache.
  static constexpr std::size_t kFloorSlot = 0, kCurrentSlot = 1, kRecentSlot = 2, kSlots = 4;
  bool store(EpochSlot&, const crypto::Key& chain, std::uint16_t epoch);
  void wipe_slot(EpochSlot&);
  bool derive_into(EpochSlot&, std::uint16_t epoch);
  const RelayKeys* relay_keys(std::uint32_t epoch, bool budgeted, std::uint64_t now);
  const RelayKeys* frame_keys(const std::uint8_t* frame);
  bool next_nonce(Nonce&);
  bool walk_team(std::uint16_t epoch, crypto::Key& chain, crypto::Key& frame,
                 crypto::Key& previous) const;
  void adopt_team(std::uint16_t epoch, const crypto::Key& chain, const crypto::Key& frame,
                  const crypto::Key& previous);
  AddressBook addresses_{};
  std::uint64_t self_ = 0;
  crypto::Key nonce_seed_{}, team_chain_{}, frame_key_{}, previous_key_{}, cover_{};
  std::array<EpochSlot, kSlots> slots_{};
  std::uint64_t nonce_counter_ = 0, budget_at_ = 0;
  std::uint32_t budget_ = kEpochLookAhead, window_ = 0;
  std::uint16_t floor_ = 0, team_epoch_ = 0;
  std::uint8_t next_recent_ = 0;
  bool seeded_ = false, relay_ready_ = false, team_ready_ = false, previous_ready_ = false;
};
}  // namespace reaper::mesh
