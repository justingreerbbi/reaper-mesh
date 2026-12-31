#pragma once
#include "reaper/frame.hpp"
#include "reaper/regional.hpp"
namespace reaper::mesh {
enum class SendState { Queued, Transmitted, Acknowledged, Failed };
// Handled includes frames relayed without being read. Control hands discovery traffic back. Proof
// hands back an epoch proof, which is forwarded only once the caller has found it new and valid.
enum class Received { Dropped, Handled, Control, Proof };
struct Outbound {
  bool used = false;
  MessageKey key{};
  std::uint64_t destination = 0;
  std::uint32_t channel = 0;
  std::array<std::uint8_t, 1024> bytes{};
  std::size_t size = 0;
  std::uint8_t part = 0, rounds = 0, failures = 0;
  std::uint64_t due = 0, deadline = 0;
  bool early_ack = false, hidden = false;
  // Whether this round follows a learned route, and whether one has been tried. A message tries at
  // most one, before its three ordinary rounds (D85).
  bool routed = false, tried_route = false;
  std::uint8_t relays = 0;  // How many radios the route goes through.
  RouteKey route{};
  // Whether its sender wants to see which radios it goes through, and what came back (D86): the key
  // to the names, and the names in order from this radio to the recipient. None means that it went
  // straight there.
  bool ask = false, traced = false;
  crypto::Key path{};
  std::array<std::uint32_t, kRouteNames> names{};
  std::uint8_t named = 0;
  SendState state = SendState::Queued;
};
// How long an origin waits after sending one fragment before the next, so relays can forward it.
// A relay waits up to the jitter J, then sends the fragment for one airtime T, and can't listen
// meanwhile. With one relay, the next fragment must start after that: 2T + J. With two or more in
// a line, the second relay's copy must also be off the air around the first: 3T + 2J. Nodes three
// hops apart can't hear each other, so longer lines need no more. Plus slack for polling and the
// channel check. Hop limit 0 means nothing relays, so there is no wait.
constexpr std::uint64_t fragment_gap_ms(std::uint32_t airtime_us, std::uint8_t hops,
                                        const Timing& timing = kFastTiming) {
  const std::uint64_t relays = hops < 2 ? hops : 2;
  const std::uint64_t t = (airtime_us + 999) / 1000;
  return relays ? (relays + 1) * t + relays * timing.jitter_ms + timing.gap_slack_ms : 0;
}
struct Inbound {
  bool used = false, complete = false, poisoned = false, hidden = false;
  MessageKey key{};
  std::uint64_t destination = 0, deadline = 0;
  std::uint64_t progress = 0;  // When its last new fragment arrived.
  std::uint32_t channel = 0;
  std::uint16_t size = 0;
  std::uint8_t received = 0, count = 0;
  std::array<std::uint8_t, 1024> bytes{};
};
// A message this node has received in full, without its text: enough to recognize a repeat, and to
// acknowledge it again if the sender missed the first ACK.
struct Finished {
  bool used = false, hidden = false;
  MessageKey key{};
  std::uint64_t destination = 0, until = 0, next_ack = 0;
  std::uint32_t channel = 0;
  std::uint16_t size = 0;
};
// Serialized core. next_tx/complete_tx are the sole radio adapter boundary.
// No register I/O, RF claims, heap allocation or wall-clock ownership.
class Mesh {
 public:
  // How long a learned route is used before the best one is looked for again. The radios on it
  // remember it a little longer. After one fails, that person's next messages go to everyone for a
  // while, and for twice as long after each failure in a row, so an unreliable route can't keep
  // costing time.
  static constexpr std::uint64_t kRouteMs = 15 * 60000, kRelayRouteMs = 20 * 60000,
                                 kRouteHoldMs = 60000;
  explicit Mesh(std::uint64_t node, bool relay = false, ChannelSet channels = {},
                std::uint8_t hops = hop_limit(kFastProfile))
      : node_(node), relay_(relay), channels_(channels), hops_(hops <= kMaxHops ? hops : 0) {
    link_.self(node);
  }
  // A channel's message needs its address key. One to a node needs that node's, unless the app
  // sends it `open`, for someone who has no address key for this node yet (D77). `ask` has the
  // radios on the way sign its ACK, and does nothing on a message without a route note.
  bool enqueue(const MessageKey&, std::uint64_t destination, std::uint32_t channel,
               const std::uint8_t*, std::size_t, std::uint64_t now, bool open = true,
               bool ask = false);
  // `signal` is how the frame was heard. A weak link never becomes part of a route.
  Received receive(const std::uint8_t*, std::size_t, std::uint64_t now, Packet& control,
                   const Signal& signal = {});
  bool receive(const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
               const Signal& signal = {}) {
    Packet ignored{};
    return receive(bytes, size, now, ignored, signal) == Received::Handled;
  }
  // Forwards a frame the caller has finished checking.
  bool forward(const std::uint8_t* bytes, std::size_t size, std::uint64_t now) {
    return relay_frame(bytes, size, now, false);
  }
  // Announces an epoch this radio's agent has started.
  bool send_proof(std::uint16_t epoch, const crypto::Key& proof, std::uint64_t now);
  bool next_tx(std::uint64_t now, Frame&);
  FrameLink& link() { return link_; }
  // Frames sent on for others since this radio started.
  std::uint32_t forwarded() const { return forwarded_; }
  void complete_tx(bool success, std::uint64_t now);
  void tick(std::uint64_t now);
  void quiesce();
  // A repeater only passes messages on. It takes none in and confirms none, because nobody is there
  // to read them (D90).
  void policy(bool relay, const ChannelSet& channels, std::uint8_t profile = kFastProfile,
              bool repeater = false) {
    quiesce();
    profile_ = profile;
    hops_ = hop_limit(profile);
    relay_ = relay || repeater;
    repeater_ = repeater;
    channels_ = channels;
    trails_ = {};
    carried_ = {};
    routes_ = {};
  }
  // Whether this radio has a route to a node to follow now.
  bool has_route(std::uint64_t node, std::uint64_t now) const;
  const std::array<Outbound, 8>& outgoing() const { return out_; }
  // Places for incoming messages. The first is only for messages of one fragment, so long messages
  // can't keep short ones out. The caller must release each complete message once it has read it.
  static constexpr std::size_t kIncoming = 9;
  const std::array<Inbound, kIncoming>& incoming() const { return in_; }
  void release(std::size_t index) {
    if (index < in_.size() && in_[index].complete)
      in_[index].used = false;
  }

 private:
  struct Forward {
    bool used = false;
    Frame frame{};
    std::uint64_t due = 0;
  };
  // The newest messages heard from one sender, where only people with a key can write as them. Kept
  // apart for each channel, so a member of one can't shut a sender out anywhere else. Boot counters
  // and sequences only go up, so an older one is a recording. Bit n of done is the message n before
  // highest.
  struct Sender {
    std::uint64_t node = 0, heard = 0, done = 0;
    std::uint32_t boot = 0, highest = 0, scope = 0;
  };
  // One private message this radio sent or passed on while everyone was passing it on: its own mark
  // on it, and the mark of the radio it came from. Enough to send the answer back the same way.
  struct Trail {
    std::uint32_t mark = 0, from = 0;  // Zero is unused.
    std::uint8_t hops = 0;
    bool own = false, weak = false;
  };
  // A route this radio passes messages along. It can't tell whose it is.
  struct Carried {
    RouteKey key{};
    std::uint64_t until = 0;
  };
  // Routes to one person: the one to follow, and the one offered in answer to their last message,
  // which is followed only once they have used it, because the offer may not have reached them.
  struct Route {
    std::uint64_t node = 0, until = 0, offered_until = 0, hold = 0, used = 0;
    RouteKey key{}, offered{};
    std::uint8_t relays = 0, failures = 0;
  };
  std::array<Trail, 64> trails_{};
  std::array<Carried, 32> carried_{};
  std::array<Route, 16> routes_{};
  std::size_t next_trail_ = 0;
  FrameLink link_{};
  std::uint64_t node_;
  bool relay_, repeater_ = false;
  std::uint32_t forwarded_ = 0;
  std::uint8_t profile_ = kFastProfile;
  ChannelSet channels_;
  std::uint8_t hops_;
  std::array<Outbound, 8> out_{};
  std::array<Inbound, kIncoming> in_{};
  std::array<Finished, 64> finished_{};
  std::array<Forward, 16> forward_{};
  // Part of the nonce of each of the last frames taken in or passed on, or 0. The oldest makes
  // room.
  std::array<std::uint32_t, 1024> seen_{};
  std::size_t next_seen_ = 0;
  std::array<Sender, 64> senders_{};
  bool boot_set_ = false;
  std::uint32_t boot_ = 0;
  std::uint32_t highest_ = 0;
  std::uint64_t submitted_ = 0;
  bool in_flight_ = false;
  int flight_index_ = -1;
  std::size_t flight_size_ = 0;
  std::size_t next_out_ = 0;
  const Timing& timing() const { return radio_timing(profile_); }
  bool queue_frame(const Frame&, std::uint64_t now, bool first = false);
  bool relay_frame(const std::uint8_t*, std::size_t, std::uint64_t now, bool weak);
  // Updates a frame's note as this radio passes it on. False if it is not this radio's to pass on.
  bool carry(Frame&, std::uint8_t hops, std::uint64_t now, bool weak);
  bool join(Frame&, std::uint64_t now, bool weak);
  void retrace(const std::uint8_t*, std::size_t, bool weak);
  Trail* trail(std::uint32_t mark);
  void leave_trail(const Trail&);
  Route* route(std::uint64_t node);
  Route& make_route(std::uint64_t node, std::uint64_t now);
  void learn(const std::uint8_t*, const Packet&, std::uint64_t now, bool weak);
  // Keeps the names an ACK brought back, for the message it answers.
  void trace(const std::uint8_t*, const Packet&, const RouteKey&);
  void sign(RouteNote&, const RouteKey&, const std::uint8_t* frame) const;
  void begin_round(Outbound&, std::uint64_t now);
  bool known(const std::uint8_t* frame) const;
  bool seen(const std::uint8_t* frame);  // Also remembers it.
  Sender* sender(const Packet&);
  bool old_boot(const Packet&);
  bool old_message(const Packet&);
  bool done(const Packet&);
  void hear(const Packet&, std::uint64_t now);
  Inbound* place(const Packet&, std::uint64_t now);
  Finished& finish(const Inbound&, std::uint64_t now);
  void ack(Finished&, const Packet& heard, const std::uint8_t* frame, std::size_t size, bool weak,
           std::uint64_t now);
};
}  // namespace reaper::mesh
