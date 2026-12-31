#include "reaper/mesh.hpp"
#include <cstring>
namespace reaper::mesh {
namespace {
bool terminal(const Outbound& r) {
  return r.state == SendState::Failed || r.state == SendState::Acknowledged ||
         (r.state == SendState::Transmitted && r.destination == kBroadcast);
}
}  // namespace
void Mesh::tick(std::uint64_t now) {
  for (auto& r : out_)
    if (r.used && !terminal(r) && now >= r.deadline)
      r.state = SendState::Failed;
  for (auto& r : in_)
    if (r.used && !r.complete && now >= r.deadline)
      r.used = false;
  for (auto& f : finished_)
    if (f.used && now >= f.until)
      f.used = false;
}
void Mesh::quiesce() {
  for (auto& r : out_)
    if (r.used && !terminal(r))
      r.state = SendState::Failed;
  for (auto& r : forward_)
    r.used = false;
  // A board adapter must cancel/finish its in-flight RF operation before changing profiles.
}
bool Mesh::enqueue(const MessageKey& key, std::uint64_t destination, std::uint32_t channel,
                   const std::uint8_t* bytes, std::size_t size, std::uint64_t now, bool open,
                   bool ask) {
  tick(now);
  if (!node_ || node_ == kBroadcast || key.origin != node_ || destination == node_ ||
      !link_.can_originate() || !channels_.contains(channel) || !valid_message_payload(bytes, size))
    return false;
  Packet p{};
  p.key = key;
  p.destination = destination;
  p.channel = channel;
  p.hidden = channel
                 ? link_.addresses().has_channel(channel)
                 : destination != kBroadcast && !open && link_.addresses().has_peer(destination);
  if (!p.hidden && !open && destination != kBroadcast)
    return false;
  p.total = size;
  p.count = (size + kFragmentBytes - 1) / kFragmentBytes;
  p.size = size < kFragmentBytes ? size : kFragmentBytes;
  if (!valid_packet(p))
    return false;
  for (const auto& r : out_)
    if (r.used && r.key == key)
      return r.destination == destination && r.channel == channel && r.size == size &&
             std::memcmp(r.bytes.data(), bytes, size) == 0;
  if (boot_set_ && key.boot != boot_)
    return false;
  if (key.sequence > highest_) {
    const auto delta = key.sequence - highest_;
    submitted_ = delta >= 64 ? 0 : submitted_ << delta;
    highest_ = key.sequence;
    submitted_ |= 1;
  } else {
    const auto delta = highest_ - key.sequence;
    if (delta >= 64 || (submitted_ & (std::uint64_t(1) << delta)))
      return false;
    submitted_ |= std::uint64_t(1) << delta;
  }
  boot_ = key.boot;
  boot_set_ = true;
  for (std::size_t index = 0; index < out_.size(); ++index) {
    auto& r = out_[index];
    if ((!r.used || terminal(r)) && !(in_flight_ && flight_index_ == static_cast<int>(index))) {
      r = {};
      r.used = true;
      r.key = key;
      r.destination = destination;
      r.channel = channel;
      r.size = size;
      r.hidden = p.hidden;
      r.ask = ask && p.hidden && destination != kBroadcast;
      std::memcpy(r.bytes.data(), bytes, size);
      r.due = now;
      r.deadline = now + timing().deadline_ms;
      return true;
    }
  }
  // The bounded local sequence window prevents reexecution after record reclamation.
  return false;
}
namespace {
std::uint32_t mark(const std::uint8_t* frame) {
  std::uint32_t value = 0;
  std::memcpy(&value, frame + kFrameNonceAt, sizeof(value));
  return value ? value : 1;
}
// A radio counts its starts in flash. One that was erased begins again at a random count, which is
// almost never this close below its old one, so it isn't mistaken for a recording.
constexpr std::uint32_t kBootsBack = 1u << 20;
constexpr std::uint32_t kWindow = 64;
// Who could have written a packet: anyone on the network, a channel's members, or one person.
std::uint32_t scope(const Packet& p) {
  return !p.hidden ? 0 : p.channel ? p.channel : ChannelSet::kNoChannel;
}
}  // namespace
bool Mesh::known(const std::uint8_t* frame) const {
  for (const auto value : seen_)
    if (value == mark(frame))
      return true;
  return false;
}
bool Mesh::seen(const std::uint8_t* frame) {
  if (known(frame))
    return true;
  seen_[next_seen_] = mark(frame);
  next_seen_ = (next_seen_ + 1) % seen_.size();
  return false;
}
// Finds the sender's row, or none in Open mode for a packet that isn't hidden. There anyone could
// have written its numbers, and use them to shut the real sender out.
Mesh::Sender* Mesh::sender(const Packet& p) {
  for (auto& s : senders_)
    if (s.node == p.key.origin && s.scope == scope(p))
      return link_.sealed() || p.hidden ? &s : nullptr;
  return nullptr;
}
bool Mesh::old_boot(const Packet& p) {
  const auto* s = sender(p);
  return s && p.key.boot < s->boot && s->boot - p.key.boot <= kBootsBack;
}
bool Mesh::old_message(const Packet& p) {
  const auto* s = sender(p);
  return old_boot(p) || (s && s->boot == p.key.boot && p.key.sequence < s->highest &&
                         s->highest - p.key.sequence >= kWindow);
}
bool Mesh::done(const Packet& p) {
  const auto* s = sender(p);
  return s && s->boot == p.key.boot && p.key.sequence <= s->highest &&
         s->highest - p.key.sequence < kWindow &&
         (s->done & (std::uint64_t(1) << (s->highest - p.key.sequence)));
}
// Notes that a message was heard, whoever it was for.
void Mesh::hear(const Packet& p, std::uint64_t now) {
  if (!link_.sealed() && !p.hidden)
    return;
  const auto& key = p.key;
  auto* s = sender(p);
  if (!s) {
    s = &senders_[0];
    for (auto& other : senders_)
      if (other.heard < s->heard || (!other.node && s->node))
        s = &other;
    *s = {};
    s->node = key.origin;
    s->scope = scope(p);
    s->boot = key.boot;
    s->highest = key.sequence;
  } else if (s->boot != key.boot) {
    s->boot = key.boot;
    s->highest = key.sequence;
    s->done = 0;
  } else if (key.sequence > s->highest) {
    const auto delta = key.sequence - s->highest;
    s->done = delta >= kWindow ? 0 : s->done << delta;
    s->highest = key.sequence;
  }
  s->heard = now;
}
Mesh::Trail* Mesh::trail(std::uint32_t mark) {
  for (auto& t : trails_)
    if (mark && t.mark == mark)
      return &t;
  return nullptr;
}
void Mesh::leave_trail(const Trail& t) {
  trails_[next_trail_] = t;
  next_trail_ = (next_trail_ + 1) % trails_.size();
}
Mesh::Route* Mesh::route(std::uint64_t node) {
  for (auto& r : routes_)
    if (r.node == node)
      return &r;
  return nullptr;
}
Mesh::Route& Mesh::make_route(std::uint64_t node, std::uint64_t now) {
  auto* r = route(node);
  if (!r) {
    r = &routes_[0];
    for (auto& other : routes_)
      if (other.used < r->used)
        r = &other;
    *r = {};
    r->node = node;
  }
  r->used = now;
  return *r;
}
bool Mesh::has_route(std::uint64_t node, std::uint64_t now) const {
  for (const auto& r : routes_)
    if (r.node == node)
      return now < r.until;
  return false;
}
// Signs an ACK in the first free place. There is one for every radio the hop limit allows.
void Mesh::sign(RouteNote& note, const RouteKey& key, const std::uint8_t* frame) const {
  if (!note.named)
    return;
  crypto::Key path{};
  std::uint32_t name = 0;
  if (!path_key(key, frame, path) || !path_name(path, node_, name))
    return;
  for (auto& place : note.names)
    if (!place) {
      place = name;
      return;
    }
}
void Mesh::trace(const std::uint8_t* bytes, const Packet& p, const RouteKey& key) {
  if (!p.route.named)
    return;
  for (auto& r : out_) {
    if (!r.used || !r.ask || r.traced || !(r.key == p.key) || r.destination != p.destination)
      continue;
    if (!path_key(key, bytes, r.path))
      return;
    // They signed on the way back, so the last is the nearest to this radio.
    r.named = 0;
    for (auto i = p.route.names.size(); i-- > 0;)
      if (p.route.names[i])
        r.names[r.named++] = p.route.names[i];
    r.traced = true;
    return;
  }
}
// An answer came back to this radio, over every radio it names. So a message can go that way.
void Mesh::learn(const std::uint8_t* bytes, const Packet& p, std::uint64_t now, bool weak) {
  auto* t = trail(p.route.label);
  RouteKey key{};
  // Only the person it was written to can make the key. Someone who changed it on the way gains
  // nothing.
  if (!t || !t->own || !link_.route_key(p.destination, bytes, key) || key != p.route.key)
    return;
  trace(bytes, p, key);
  if (weak)
    return;
  *t = {};
  auto& r = make_route(p.destination, now);
  if (now < r.hold)
    return;
  r.key = key;
  r.until = now + kRouteMs;
  r.relays = p.route.relays;
}
// A better copy of a message this radio has already passed on. The first copy is the fastest, but
// if it was hard to hear, one from a radio no farther from the sender replaces it. Radios farther
// away never do, so the way back can't run in a circle.
void Mesh::retrace(const std::uint8_t* bytes, std::size_t size, bool weak) {
  RouteNote note{};
  std::uint32_t mark = 0;
  if (weak || !link_.route_note(bytes, size, note) || note.kind != RouteKind::Learn ||
      !note.label || !link_.route_mark(bytes, mark))
    return;
  auto* t = trail(mark);
  if (t && !t->own && t->weak && (bytes[kFrameHopsAt] & 7) >= t->hops) {
    t->from = note.label;
    t->weak = false;
  }
}
bool Mesh::carry(Frame& frame, std::uint8_t hops, std::uint64_t now, bool weak) {
  RouteNote note{};
  if (!link_.route_note(frame.bytes.data(), frame.size, note))
    return false;
  if (note.kind == RouteKind::Follow) {
    for (const auto& c : carried_) {
      std::uint32_t label = 0;
      if (now < c.until && follow_label(c.key, frame.bytes.data(), label) && label == note.label) {
        if (!note.named)
          return true;
        sign(note, c.key, frame.bytes.data());
        return link_.replace_note(frame.bytes.data(), frame.size, note);
      }
    }
    return false;
  }
  if (note.kind == RouteKind::Learn) {
    Trail t{};
    if (!link_.route_mark(frame.bytes.data(), t.mark))
      return false;
    t.from = note.label;
    t.hops = hops;
    t.weak = weak;
    leave_trail(t);
    note.label = t.mark;
    return link_.replace_note(frame.bytes.data(), frame.size, note);
  }
  return true;
}
// Joins the route an answer is marking out, if it names this radio, and names the next one back.
bool Mesh::join(Frame& frame, std::uint64_t now, bool weak) {
  RouteNote note{};
  if (weak || !link_.route_note(frame.bytes.data(), frame.size, note) ||
      note.kind != RouteKind::Answer || note.relays >= kMaxHops)
    return false;
  auto* t = trail(note.label);
  if (!t || t->own || t->weak || !t->from)
    return false;
  auto* slot = &carried_[0];
  for (auto& c : carried_)
    if (c.until < slot->until)
      slot = &c;
  *slot = {note.key, now + kRelayRouteMs};
  note.label = t->from;
  ++note.relays;
  sign(note, note.key, frame.bytes.data());
  *t = {};
  return link_.replace_note(frame.bytes.data(), frame.size, note);
}
bool Mesh::queue_frame(const Frame& frame, std::uint64_t now, bool first) {
  std::uint64_t jitter = node_;
  for (unsigned i = 0; i < 8; ++i)
    jitter ^= std::uint64_t(frame.bytes[kFrameNonceAt + i]) << (i * 8);
  // One that joined a route takes the place of the copy that hadn't gone out yet.
  if (first)
    for (auto& f : forward_)
      if (f.used && !std::memcmp(f.frame.bytes.data() + kFrameNonceAt,
                                 frame.bytes.data() + kFrameNonceAt, sizeof(Nonce)))
        f.used = false;
  for (auto& f : forward_)
    if (!f.used) {
      f.used = true;
      f.frame = frame;
      f.due = now + 10 + jitter % (timing().jitter_ms - 9);
      if (first)
        f.due = now + 10;
      return true;
    }
  return false;
}
bool Mesh::relay_frame(const std::uint8_t* bytes, std::size_t size, std::uint64_t now, bool weak) {
  const bool again = seen(bytes);
  FrameRoute route{};
  if (!relay_ || !parse_route(bytes, size, route))
    return true;
  Frame frame{};
  std::memcpy(frame.bytes.data(), bytes, size);
  frame.size = size;
  // An answer that names this radio goes on at once, ahead of the copies that don't lead anywhere.
  // It may arrive after one of those, so it goes on even if this radio has sent one already. That
  // happens once, because joining uses up the mark it was named by.
  const bool routed = bytes[0] == kRoutedFrameByte;
  const bool joined = routed && route.hops && join(frame, now, weak);
  if (again && !joined) {
    if (routed)
      retrace(bytes, size, weak);
    return true;
  }
  if (!route.hops || (routed && !joined && !carry(frame, route.hops, now, weak)))
    return true;
  return decrement_hops(frame.bytes.data(), size) && queue_frame(frame, now, joined);
}
bool Mesh::send_proof(std::uint16_t epoch, const crypto::Key& proof, std::uint64_t now) {
  Frame frame{};
  if (!link_.seal_proof(epoch, proof, hops_, frame))
    return false;
  seen(frame.bytes.data());  // Its own echo must not be forwarded back.
  return queue_frame(frame, now);
}
// Finds a place for a new message. When all are taken, an unfinished message can lose its place, so
// that neither one sender nor messages that never finish can keep everyone else out:
//   1. one spoiled by a conflicting fragment;
//   2. the most stalled one of the sender holding the most, if the new sender would hold fewer;
//   3. the most stalled one, once it has waited long enough that its sender has likely gone.
// Otherwise the new message waits for a later round. Taking places from messages that are still
// arriving would leave none of them finished on a busy network.
Inbound* Mesh::place(const Packet& p, std::uint64_t now) {
  if (p.count == 1 && !in_[0].used)
    return &in_[0];
  const auto held = [this](std::uint64_t origin) {
    std::size_t n = 0;
    for (std::size_t i = 1; i < in_.size(); ++i)
      n += in_[i].used && in_[i].key.origin == origin;
    return n;
  };
  Inbound *spoiled = nullptr, *stalled = nullptr, *crowded = nullptr;
  std::size_t most = 0;
  for (std::size_t i = 1; i < in_.size(); ++i) {
    auto& r = in_[i];
    if (!r.used)
      return &r;
    if (r.complete)
      continue;
    if (r.poisoned)
      spoiled = &r;
    if (!stalled || r.progress < stalled->progress)
      stalled = &r;
    const auto n = held(r.key.origin);
    if (n > most || (n == most && r.progress < crowded->progress)) {
      most = n;
      crowded = &r;
    }
  }
  if (spoiled)
    return spoiled;
  if (crowded && most > held(p.key.origin) + 1)
    return crowded;
  return stalled && now - stalled->progress >= timing().stalled_ms ? stalled : nullptr;
}
// Remembers a message as received. When the list is full the oldest goes, so it never keeps a new
// message out. A repeat of a forgotten one is delivered again, and agents drop it by its ID.
Finished& Mesh::finish(const Inbound& r, std::uint64_t now) {
  Finished* slot = &finished_[0];
  for (auto& f : finished_) {
    if (!f.used) {
      slot = &f;
      break;
    }
    if (f.until < slot->until)
      slot = &f;
  }
  *slot = {};
  slot->used = true;
  slot->key = r.key;
  slot->destination = r.destination;
  slot->channel = r.channel;
  slot->size = r.size;
  slot->hidden = r.hidden;
  slot->until = now + timing().complete_ms;
  return *slot;
}
// The ACK goes back the way the message came: along the route it followed, or, for one that is
// looking for a route, to everyone with the way back marked on it.
void Mesh::ack(Finished& r, const Packet& heard, const std::uint8_t* frame_heard, std::size_t size,
               bool weak, std::uint64_t now) {
  if (r.destination == kBroadcast || now < r.next_ack)
    return;
  Packet p{};
  p.kind = PacketKind::Ack;
  p.hidden = r.hidden;
  p.channel = r.channel;
  p.key = r.key;
  p.destination = r.destination;
  p.hops = hops_;
  if (heard.route.kind == RouteKind::Learn && !weak && heard.route.label) {
    p.route.kind = RouteKind::Answer;
    p.route.label = heard.route.label;
  } else if (heard.route.kind == RouteKind::Follow) {
    if (auto* known = route(r.key.origin)) {
      const auto follows = [&](const RouteKey& key, std::uint64_t until) {
        std::uint32_t label = 0;
        return now < until && follow_label(key, frame_heard, label) && label == heard.route.label;
      };
      FrameRoute hops{};
      if (follows(known->offered, known->offered_until) && parse_route(frame_heard, size, hops)) {
        // They have it and it works, so this radio can use it too.
        p.route.kind = RouteKind::Follow;
        p.route.key = known->offered;
        if (now >= known->until && now >= known->hold) {
          known->key = known->offered;
          known->until = known->offered_until;
          known->relays = hops.limit - hops.hops;
        }
      } else if (follows(known->key, known->until)) {
        p.route.kind = RouteKind::Follow;
        p.route.key = known->key;
      }
    }
  }
  p.route.named = heard.route.ask && p.route.kind != RouteKind::None;
  Frame frame{};
  if (!link_.seal(p, frame))
    return;
  if (p.route.kind == RouteKind::Answer) {
    auto& offer = make_route(r.key.origin, now);
    if (link_.route_key(r.key.origin, frame.bytes.data(), offer.offered))
      offer.offered_until = now + kRouteMs;
  }
  seen(frame.bytes.data());  // An ACK names the original sender, so an echo needs this mark.
  if (queue_frame(frame, now))
    r.next_ack = now + timing().ack_ms;
}
Received Mesh::receive(const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
                       Packet& control, const Signal& signal) {
  tick(now);
  const bool weak = weak_signal(signal, radio_profile(profile_).spreading_factor);
  if (!node_ || node_ == kBroadcast)
    return Received::Dropped;
  Packet p{};
  const auto result = link_.receive(bytes, size, now, p);
  if (result == FrameResult::Rejected)
    return Received::Dropped;
  if (result == FrameResult::Proof)
    return Received::Proof;
  const auto relayed = [&] {
    return relay_frame(bytes, size, now, weak) ? Received::Handled : Received::Dropped;
  };
  if (result == FrameResult::RelayOnly)
    return relayed();
  // A copy that left the route can arrive before the one that didn't, so this comes first.
  if (p.route.kind == RouteKind::Answer && p.key.origin == node_)
    learn(bytes, p, now, weak);
  // The same frame again is an echo or a recording. A sender's own repeats are new frames.
  if (known(bytes))
    return Received::Dropped;
  if (p.kind != PacketKind::Data && p.kind != PacketKind::Ack) {
    if (p.key.origin != node_ && old_boot(p))
      return Received::Dropped;
    seen(bytes);
    control = p;
    return Received::Control;
  }
  if (p.key.origin != node_ && old_message(p))
    return Received::Dropped;
  if (repeater_)
    return p.destination == node_ || p.key.origin == node_ ? Received::Dropped : relayed();
  if (p.kind == PacketKind::Data && p.key.origin != node_)
    hear(p, now);
  // Channel membership decides delivery, not relaying: channel content is end-to-end encrypted.
  if (!channels_.contains(p.channel)) {
    if (!relay_)
      return Received::Dropped;
    return relayed();
  }
  if (p.kind == PacketKind::Ack && p.key.origin == node_) {
    for (auto& r : out_)
      if (r.used && r.key == p.key && r.destination == p.destination && r.channel == p.channel &&
          r.hidden == p.hidden && !terminal(r)) {
        std::uint32_t label = 0;
        if (p.route.kind == RouteKind::Follow && follow_label(r.route, bytes, label) &&
            label == p.route.label)
          trace(bytes, p, r.route);
        // Exact timeout takes precedence. ACK arriving just before final TX completion
        // is retained, but publication waits for the adapter's full transmit result.
        if (auto* known = r.routed ? route(r.destination) : nullptr)
          known->failures = 0;
        if (r.state == SendState::Transmitted)
          r.state = SendState::Acknowledged;
        else if (in_flight_ && flight_index_ >= 0 && &out_[flight_index_] == &r)
          r.early_ack = true;
        return Received::Handled;
      }
    return Received::Dropped;
  }
  if (p.kind == PacketKind::Data && p.key.origin == node_)
    return Received::Dropped;
  if (p.kind == PacketKind::Data && (p.destination == node_ || p.destination == kBroadcast)) {
    for (auto& f : finished_)
      if (f.used && f.key == p.key && f.hidden == p.hidden) {
        if (f.destination != p.destination || f.channel != p.channel || f.size != p.total)
          return Received::Dropped;
        ack(f, p, bytes, size, weak, now);
        if (p.destination != node_)
          return relayed();
        seen(bytes);
        return Received::Handled;
      }
    if (done(p))
      return Received::Dropped;
    Inbound* record = nullptr;
    for (auto& r : in_)
      if (r.used && !r.complete && r.key == p.key && r.hidden == p.hidden) {
        record = &r;
        break;
      }
    if (!record) {
      record = place(p, now);
      // With no place for it here, a message for everyone is still passed on.
      if (!record)
        return p.destination == node_ ? Received::Dropped : relayed();
      *record = {};
      record->used = true;
      record->key = p.key;
      record->destination = p.destination;
      record->channel = p.channel;
      record->size = p.total;
      record->hidden = p.hidden;
      record->count = p.count;
      record->deadline = now + timing().reassembly_ms;
      record->progress = now;
    }
    auto& r = *record;
    if (r.poisoned || r.destination != p.destination || r.channel != p.channel ||
        r.size != p.total || r.count != p.count)
      return Received::Dropped;
    auto* target = r.bytes.data() + p.index * kFragmentBytes;
    if (r.received & (1u << p.index)) {
      if (std::memcmp(target, p.bytes.data(), p.size)) {
        r.poisoned = true;
        return Received::Dropped;
      }
    } else {
      std::memcpy(target, p.bytes.data(), p.size);
      r.received |= 1u << p.index;
      r.progress = now;
      if (r.received == (1u << r.count) - 1) {
        if (!valid_message_payload(r.bytes.data(), r.size)) {
          r.poisoned = true;
          return Received::Dropped;
        }
        r.complete = true;
        if (auto* s = sender(p))
          s->done |= std::uint64_t(1) << (s->highest - p.key.sequence);
        ack(finish(r, now), p, bytes, size, weak, now);
      }
    }
    if (p.destination == node_) {
      seen(bytes);
      return Received::Handled;
    }
  }
  return relayed();
}
// Chooses how a round goes out. A route that got no ACK is given up, and everyone passes the
// message on from then.
void Mesh::begin_round(Outbound& r, std::uint64_t now) {
  if (!r.hidden || r.destination == kBroadcast)
    return;
  auto* known = route(r.destination);
  if (r.tried_route) {
    if (r.routed && known) {
      if (known->key == r.route)
        known->until = 0;
      if (known->offered == r.route)
        known->offered_until = 0;
      const auto hold = kRouteHoldMs << known->failures;
      known->hold = now + (hold < kRouteMs ? hold : kRouteMs);
      if (hold < kRouteMs)
        ++known->failures;
    }
    r.routed = false;
  } else if (known && now < known->until && !r.rounds) {
    r.routed = true;
    r.route = known->key;
    r.relays = known->relays;
    known->used = now;
  } else {
    r.routed = false;
  }
}
bool Mesh::next_tx(std::uint64_t now, Frame& frame) {
  tick(now);
  if (in_flight_)
    return false;
  for (auto& f : forward_)
    if (f.used && now >= f.due) {
      frame = f.frame;
      f.used = false;
      in_flight_ = true;
      flight_index_ = -1;
      return true;
    }
  for (std::size_t i = 0; i < out_.size(); ++i) {
    auto index = (next_out_ + i) % out_.size();
    auto& r = out_[index];
    if (!r.used || terminal(r) || r.rounds >= 3 || now < r.due)
      continue;
    if (!r.part)
      begin_round(r, now);
    Packet p{};
    p.key = r.key;
    p.destination = r.destination;
    p.channel = r.channel;
    p.hidden = r.hidden;
    if (r.routed) {
      p.route.kind = RouteKind::Follow;
      p.route.key = r.route;
    } else if (r.hidden && r.destination != kBroadcast) {
      p.route.kind = RouteKind::Learn;
    }
    p.route.ask = r.ask;
    p.total = r.size;
    p.count = (r.size + kFragmentBytes - 1) / kFragmentBytes;
    p.index = r.part;
    p.hops = hops_;
    const auto offset = r.part * kFragmentBytes;
    p.size = r.size - offset < kFragmentBytes ? r.size - offset : kFragmentBytes;
    std::memcpy(p.bytes.data(), r.bytes.data() + offset, p.size);
    if (!link_.seal(p, frame)) {
      r.state = SendState::Failed;  // Fails closed: nothing goes out without its keys.
      continue;
    }
    if (p.route.kind == RouteKind::Learn) {
      Trail t{};
      t.own = link_.route_mark(frame.bytes.data(), t.mark);
      if (t.own)
        leave_trail(t);
    }
    in_flight_ = true;
    flight_index_ = static_cast<int>(index);
    flight_size_ = frame.size;
    next_out_ = (index + 1) % out_.size();
    return true;
  }
  return false;
}
void Mesh::complete_tx(bool success, std::uint64_t now) {
  tick(now);
  if (!in_flight_)
    return;
  const auto index = flight_index_;
  in_flight_ = false;
  flight_index_ = -1;
  if (index < 0) {
    if (success && forwarded_ != 0xffffffff)
      ++forwarded_;
    return;
  }
  auto& r = out_[index];
  if (terminal(r))
    return;
  if (r.early_ack) {
    r.state = SendState::Acknowledged;
    return;
  }
  if (!success) {
    if (++r.failures >= 3)
      r.state = SendState::Failed;
    else
      r.due = now + 200;
    return;
  }
  const auto airtime = airtime_us(flight_size_, radio_profile(profile_));
  if (++r.part == (r.size + kFragmentBytes - 1) / kFragmentBytes) {
    r.part = 0;
    if (r.routed)
      r.tried_route = true;
    else
      ++r.rounds;
    r.state = r.early_ack ? SendState::Acknowledged : SendState::Transmitted;
    r.due =
        now + timing().retry_ms + std::uint64_t(timing().retry_airtimes) * ((airtime + 999) / 1000);
  } else {
    // Leave the air to relays forwarding this fragment; otherwise a relay is still sending it
    // when the next one arrives, and misses it the same way every round.
    r.due =
        now + fragment_gap_ms(airtime, r.routed && r.relays < hops_ ? r.relays : hops_, timing());
  }
}
}  // namespace reaper::mesh
