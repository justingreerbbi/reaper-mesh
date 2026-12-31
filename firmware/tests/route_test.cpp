// Learned routes for private messages (D85), on the real mesh code. Radios here take real airtime,
// can't listen while they send, check the channel first, and lose frames that overlap. That is a
// simulation: it says nothing about real range or interference.
#include "reaper/mesh.hpp"
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <memory>
#include <set>
#include <string>
#include <vector>
namespace m = reaper::mesh;
namespace c = reaper::crypto;
using Bytes = std::vector<std::uint8_t>;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
namespace {
c::Key filled(std::uint8_t value) {
  c::Key k{};
  k.fill(value);
  return k;
}
constexpr int kGood = 20, kNone = -1000;  // Quarter-dB of SNR.
struct Sent {
  int from;
  std::uint64_t start, end;
  Bytes bytes;
};
// Radios are numbered from 0. Their IDs are spread out like real ones, which are random: how long a
// radio waits before passing a frame on depends on its ID.
constexpr std::uint64_t id(int n) {
  return std::uint64_t(n + 1) * 0x9e3779b97f4a7c15u;
}
struct World {
  std::vector<std::unique_ptr<m::Mesh>> nodes;
  std::vector<std::vector<int>> heard;  // [from][to]
  std::vector<bool> on;
  std::vector<int> sending;
  std::vector<std::uint64_t> backoff;
  std::vector<Sent> log;
  std::vector<std::uint32_t> delivered;
  std::uint64_t now = 0;
  std::uint32_t random = 0x73550728, sequence = 0;
  std::uint8_t profile = m::kFastProfile;
  bool ask = false;     // Whether messages ask which radios they go through.
  std::size_t old = 0;  // Everything before this in the log ended long ago.
  explicit World(int count, std::uint8_t preset = m::kFastProfile) : profile(preset) {
    heard.assign(count, std::vector<int>(count, kNone));
    on.assign(count, true);
    sending.assign(count, -1);
    backoff.assign(count, 0);
    delivered.assign(count, 0);
    for (int i = 0; i < count; ++i) {
      nodes.push_back(nullptr);
      start(i);
    }
  }
  // Turns a radio on with nothing remembered, as after a restart.
  void start(int i) {
    nodes[i] = std::make_unique<m::Mesh>(id(i), true);
    auto seed = filled(static_cast<std::uint8_t>(i));
    const auto fresh = next();
    std::memcpy(seed.data(), &fresh, sizeof(fresh));
    nodes[i]->link().seed(seed);
    if (!nodes[i]->link().use_open_mode())
      std::abort();
    nodes[i]->policy(true, m::ChannelSet{}, profile);
  }
  std::uint32_t next() {
    random ^= random << 13;
    random ^= random >> 17;
    random ^= random << 5;
    return random;
  }
  void link(int a, int b, int snr = kGood) { heard[a][b] = heard[b][a] = snr; }
  void know(int a, int b) {
    auto pair = filled(0x40);
    pair[0] = static_cast<std::uint8_t>(a);
    pair[1] = static_cast<std::uint8_t>(b);
    if (!nodes[a]->link().addresses().set_peer(id(b), pair) ||
        !nodes[b]->link().addresses().set_peer(id(a), pair))
      std::abort();
  }
  void step() {
    const auto count = static_cast<int>(nodes.size());
    for (int n = 0; n < count; ++n) {
      if (sending[n] < 0 || log[sending[n]].end != now)
        continue;
      const auto done = static_cast<std::size_t>(sending[n]);
      sending[n] = -1;
      if (!on[n])
        continue;
      nodes[n]->complete_tx(true, now);
      for (int to = 0; to < count; ++to) {
        if (to == n || !on[to] || heard[n][to] == kNone)
          continue;
        bool clear = true;
        for (auto i = old; i < log.size(); ++i)
          if (i != done && log[i].start < log[done].end && log[done].start < log[i].end &&
              (log[i].from == to || heard[log[i].from][to] != kNone))
            clear = false;
        if (clear)
          nodes[to]->receive(log[done].bytes.data(), log[done].bytes.size(), now,
                             m::make_signal(-90, heard[n][to]));
      }
    }
    while (old < log.size() && log[old].end + 3000 < now)
      ++old;
    // The channel check notices a frame a few symbols after it starts.
    const std::uint64_t notice = profile == m::kFastProfile ? 2 : 20;
    for (int n = 0; n < count; ++n) {
      if (!on[n])
        continue;
      auto& node = *nodes[n];
      node.tick(now);
      for (std::size_t i = 0; i < node.incoming().size(); ++i)
        if (node.incoming()[i].used && node.incoming()[i].complete) {
          ++delivered[n];
          node.release(i);
        }
      if (sending[n] >= 0 || now < backoff[n])
        continue;
      bool busy = false;
      for (auto i = old; i < log.size(); ++i)
        if (log[i].start + notice <= now && now < log[i].end && heard[log[i].from][n] != kNone)
          busy = true;
      if (busy) {
        const auto frame = m::airtime_ms(m::kMaxPacketBytes, m::radio_profile(profile));
        backoff[n] = now + frame / 8 + next() % (frame / 2);
        continue;
      }
      m::Frame frame{};
      if (!node.next_tx(now, frame))
        continue;
      log.push_back({n,
                     now,
                     now + m::airtime_ms(frame.size, m::radio_profile(profile)),
                     {frame.bytes.begin(), frame.bytes.begin() + frame.size}});
      sending[n] = static_cast<int>(log.size() - 1);
    }
    ++now;
  }
  void run(std::uint64_t ms) {
    for (const auto end = now + ms; now < end;)
      step();
  }
  struct Result {
    bool acknowledged = false, routed = false;
    std::uint64_t took = 0, airtime = 0;
    std::size_t frames = 0;
    unsigned relays = 0;
    std::set<int> senders;
    // Which radios the sender could name, in order, or -1 for one it doesn't know.
    bool traced = false, traced_late = false;
    std::vector<int> path;
  };
  std::vector<int> names(const m::Outbound& r) const {
    std::vector<int> found;
    for (std::size_t i = 0; i < r.named; ++i) {
      found.push_back(-1);
      for (int n = 0; n < static_cast<int>(nodes.size()); ++n) {
        std::uint32_t name = 0;
        if (m::path_name(r.path, id(n), name) && name == r.names[i])
          found.back() = n;
      }
    }
    return found;
  }
  // Sends one private message, and lets the air go quiet after it.
  Result send(int from, int to, std::size_t size = 40) {
    const auto first = log.size();
    const auto started = now;
    const Bytes body(size, 'x');
    m::MessageKey key{};
    key.origin = id(from);
    key.boot = 9;
    key.sequence = ++sequence;
    Result result{};
    if (!nodes[from]->enqueue(key, id(to), 0, body.data(), size, now, false, ask))
      return result;
    const auto find = [&]() -> const m::Outbound& {
      for (const auto& r : nodes[from]->outgoing())
        if (r.used && r.key == key)
          return r;
      std::abort();
    };
    while (find().state == m::SendState::Queued || find().state == m::SendState::Transmitted)
      step();
    result.acknowledged = find().state == m::SendState::Acknowledged;
    result.routed = find().routed;
    result.relays = find().relays;
    const bool soon = find().traced;
    result.took = now - started;
    run(profile == m::kFastProfile ? 2000 : 12000);
    result.traced = find().traced;
    result.traced_late = result.traced && !soon;
    result.path = names(find());
    result.frames = log.size() - first;
    for (auto i = first; i < log.size(); ++i) {
      result.senders.insert(log[i].from);
      result.airtime += log[i].end - log[i].start;
    }
    return result;
  }
  // Writes until there is a route. Copies can collide while everyone passes a message on, so the
  // first one doesn't always find it. Returns the last message sent without one.
  Result learn(int from, int to) {
    Result result{};
    for (int i = 0; i < 8 && !nodes[from]->has_route(id(to), now); ++i)
      result = send(from, to);
    return nodes[from]->has_route(id(to), now) ? result : Result{};
  }
};
// Two people who can't hear each other, with `between` radios that each hear both and one another.
World crowd(int between, std::uint8_t profile = m::kFastProfile) {
  World w(between + 2, profile);
  for (int a = 0; a < between + 2; ++a)
    for (int b = a + 1; b < between + 2; ++b)
      if (a != 0 || b != 1)
        w.link(a, b);
  w.know(0, 1);
  return w;
}
m::RouteNote note_of(m::FrameLink& link, const Bytes& frame) {
  m::RouteNote note{};
  link.route_note(frame.data(), frame.size(), note);
  return note;
}
}  // namespace
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  if (scenario == "learn") {
    // The first message goes to everyone. The next ones use one radio of the eight.
    for (const auto profile : {m::kFastProfile, m::kLongProfile}) {
      auto w = crowd(8, profile);
      const auto first = w.learn(0, 1);
      CHECK(first.acknowledged && !first.routed && first.senders.size() == 10);
      const auto before = w.delivered[1];
      const auto second = w.send(0, 1);
      CHECK(second.acknowledged && second.routed && second.relays == 1);
      CHECK(second.frames == 4 && second.senders.size() == 3);
      CHECK(w.delivered[1] == before + 1);
      // The other person now has it too, because it was used.
      const auto back = w.send(1, 0);
      CHECK(back.acknowledged && back.routed && back.relays == 1 && back.frames == 4);
      // A long message, and nothing is delivered twice.
      const auto longest = w.send(0, 1, 1024);
      CHECK(longest.acknowledged && longest.routed && longest.frames == 16);
      CHECK(w.delivered[1] == before + 2 && w.delivered[0] == 1);
      std::cerr << "8 radios between, " << m::preset_name(profile) << ": " << first.frames
                << " frames, then " << second.frames << '\n';
    }
  } else if (scenario == "direct") {
    // Two people in range of each other, with a crowd around them. Nobody else repeats it.
    auto w = crowd(8);
    w.link(0, 1);
    CHECK(w.learn(0, 1).acknowledged);
    const auto second = w.send(0, 1);
    CHECK(second.routed && second.acknowledged && second.relays == 0 && second.frames == 2);
    // With nobody to wait for between pieces, a long one is also faster.
    const auto longest = w.send(0, 1, 1024);
    CHECK(longest.routed && longest.acknowledged && longest.frames == 8 && longest.took < 1000);
  } else if (scenario == "line") {
    // Through two radios, and a third off to the side that could only waste airtime.
    World w(5);
    w.link(0, 2);
    w.link(2, 3);
    w.link(3, 1);
    w.link(2, 4);
    w.know(0, 1);
    CHECK(w.learn(0, 1).acknowledged);
    const auto second = w.send(0, 1, 1024);
    CHECK(second.routed && second.acknowledged && second.relays == 2);
    CHECK(second.senders == (std::set<int>{0, 1, 2, 3}));
    CHECK(second.frames == 3 * 7 + 3);
  } else if (scenario == "far") {
    // As many radios in a row as each setting allows (D89): the whole way is found, shown and
    // followed in both directions, and the answer is back before the sender tries again. One more
    // radio is too many, and nobody claims that the message arrived.
    for (const auto profile : {m::kFastProfile, m::kLongProfile}) {
      const int most = m::hop_limit(profile);
      CHECK(most == (profile == m::kFastProfile ? 7 : 5));
      for (const int between : {most, most + 1}) {
        World w(between + 2, profile);
        std::vector<int> way;
        for (int n = 2; n < between + 2; ++n) {
          w.link(n == 2 ? 0 : n - 1, n);
          way.push_back(n);
        }
        w.link(between + 1, 1);
        w.know(0, 1);
        w.ask = true;
        const auto first = w.send(0, 1);
        if (between > most) {
          CHECK(!first.acknowledged && !w.delivered[1]);
          continue;
        }
        CHECK(first.acknowledged && first.path == way);
        for (const std::size_t size : {5u, 40u, 160u}) {
          const auto there = w.send(0, 1, size);
          CHECK(there.acknowledged && there.routed && int(there.relays) == most);
          CHECK(there.path == way && int(there.frames) == 2 * (most + 1));
        }
        const auto back = w.send(1, 0);
        std::reverse(way.begin(), way.end());
        CHECK(back.acknowledged && back.routed && back.path == way);
        // The longest message has seven pieces, and one may get lost on the way. It still arrives.
        CHECK(w.send(1, 0, 1024).acknowledged);
        CHECK(w.delivered[1] == 4 && w.delivered[0] == 2);
      }
    }
  } else if (scenario == "lost") {
    // The radio on the route goes away. The same message still arrives, through another.
    auto w = crowd(3);
    CHECK(w.learn(0, 1).acknowledged);
    const auto routed = w.send(0, 1);
    CHECK(routed.routed);
    for (const int n : routed.senders)
      if (n > 1)
        w.on[n] = false;
    auto before = w.delivered[1];
    const auto after = w.send(0, 1);
    CHECK(after.acknowledged && !after.routed && w.delivered[1] == before + 1);
    CHECK(after.took < 15000);
    // For a minute everyone passes messages on, then a new route is learned.
    const auto soon = w.send(0, 1);
    CHECK(soon.acknowledged && !soon.routed && !w.nodes[0]->has_route(id(1), w.now));
    w.run(m::Mesh::kRouteHoldMs);
    CHECK(w.learn(0, 1).acknowledged);
    const auto again = w.send(0, 1);
    CHECK(again.acknowledged && again.routed && again.frames == 4);
    // Everyone between is gone. Nothing claims to have arrived.
    for (int n = 2; n < 5; ++n)
      w.on[n] = false;
    before = w.delivered[1];
    CHECK(!w.send(0, 1).acknowledged && w.delivered[1] == before);
  } else if (scenario == "moved") {
    // 1 walks out of reach of radio 2 and into reach of 4, which is beyond 3.
    World w(5);
    w.link(0, 2);
    w.link(2, 1);
    w.link(0, 3);
    w.link(3, 4);
    w.know(0, 1);
    CHECK(w.learn(0, 1).acknowledged && w.send(0, 1).routed);
    w.link(2, 1, kNone);
    w.link(4, 1);
    const auto before = w.delivered[1];
    const auto moved = w.send(0, 1);
    CHECK(moved.acknowledged && !moved.routed && w.delivered[1] == before + 1);
    w.run(m::Mesh::kRouteHoldMs);
    CHECK(w.learn(0, 1).acknowledged);
    const auto found = w.send(0, 1);
    CHECK(found.acknowledged && found.routed && found.relays == 2);
  } else if (scenario == "restart") {
    // A radio on the route restarts and remembers nothing. So does the person written to.
    auto w = crowd(1);
    CHECK(w.learn(0, 1).acknowledged && w.send(0, 1).routed);
    w.start(2);
    const auto relay = w.send(0, 1);
    CHECK(relay.acknowledged && !relay.routed);
    w.run(m::Mesh::kRouteHoldMs);
    CHECK(w.learn(0, 1).acknowledged && w.send(0, 1).routed);
    w.start(1);
    w.know(0, 1);
    CHECK(w.send(0, 1).acknowledged);
  } else if (scenario == "expiry") {
    // A route is looked for again after a while, even if it still works, so a better one is found.
    World w(4);
    w.link(0, 2);
    w.link(2, 3);
    w.link(3, 1);
    w.know(0, 1);
    CHECK(w.learn(0, 1).acknowledged && w.send(0, 1).relays == 2);
    w.link(2, 1);
    w.run(m::Mesh::kRouteMs);
    CHECK(!w.nodes[0]->has_route(id(1), w.now));
    CHECK(w.learn(0, 1).acknowledged);
    const auto better = w.send(0, 1);
    CHECK(better.acknowledged && better.routed && better.relays == 1);
  } else if (scenario == "weak") {
    // They can just hear each other. A route is not built on that, so everyone still helps.
    auto w = crowd(2);
    w.link(0, 1, -20);
    for (int i = 0; i < 3; ++i) {
      const auto sent = w.send(0, 1);
      CHECK(sent.acknowledged && !sent.routed);
    }
    // A radio that first hears a message badly takes a better copy as its way back. Radio 2 hears
    // the sender badly and 3 well, and only 2 reaches the other person.
    World better(4);
    better.link(0, 3);
    better.link(0, 2, -20);
    better.link(3, 2);
    better.link(2, 1);
    better.know(0, 1);
    better.send(0, 1);
    // Radio 3 is no closer to the sender than 2 by count, so its copy can't be told from one that
    // went in a circle. No route comes of it, and messages still arrive.
    CHECK(!better.nodes[0]->has_route(id(1), better.now) && better.delivered[1] == 1);
    // From a radio at the same distance as the first it can be used.
    World same(5);
    same.link(0, 3);
    same.link(0, 4);
    same.link(3, 2, -20);
    same.link(4, 2);
    same.link(2, 1);
    same.know(0, 1);
    CHECK(same.learn(0, 1).acknowledged);
    const auto routed = same.send(0, 1);
    CHECK(routed.routed && routed.acknowledged && routed.senders == (std::set<int>{0, 1, 2, 4}));
  } else if (scenario == "oneway") {
    // Radio 2 reaches the other person and can't hear them. Radio 3 carries the answers.
    World w(4);
    w.link(0, 2);
    w.heard[2][1] = kGood;
    w.link(0, 3);
    w.heard[1][3] = kGood;
    w.know(0, 1);
    // The route found may lead back a way that doesn't work. It costs a retry, never a message.
    for (int i = 0; i < 12; ++i)
      CHECK(w.send(0, 1).acknowledged);
    CHECK(w.delivered[1] == 12);
  } else if (scenario == "team") {
    // Radios that hold only a team's relay key learn and carry routes too. Outsiders do nothing.
    auto w = crowd(3);
    const auto relay = filled(0x11), team = filled(0x22), other = filled(0x33);
    CHECK(w.nodes[0]->link().set_chains(relay, 0, &team, 0, filled(0x44)));
    CHECK(w.nodes[1]->link().set_chains(relay, 0, &team, 0, filled(0x44)));
    CHECK(w.nodes[2]->link().set_chains(relay, 0, nullptr, 0, filled(0x44)));
    CHECK(w.nodes[3]->link().set_chains(relay, 0, nullptr, 0, filled(0x44)));
    CHECK(w.nodes[4]->link().set_chains(other, 0, &other, 0, filled(0x55)));
    CHECK(w.learn(0, 1).acknowledged);
    const auto second = w.send(0, 1);
    CHECK(second.routed && second.acknowledged && second.frames == 4);
    CHECK(!second.senders.count(4));
    for (const auto& sent : w.log) {
      m::RouteNote note{};
      CHECK(!w.nodes[4]->link().route_note(sent.bytes.data(), sent.bytes.size(), note));
    }
  } else if (scenario == "trace") {
    // Through two radios and back, with names in order from whoever sent it. The first message,
    // which everyone passes on, shows its way too.
    for (const auto profile : {m::kFastProfile, m::kLongProfile}) {
      World w(5, profile);
      w.link(0, 2);
      w.link(2, 3);
      w.link(3, 1);
      w.link(2, 4);
      w.know(0, 1);
      w.ask = true;
      const auto first = w.send(0, 1);
      CHECK(first.acknowledged && !first.routed && first.traced);
      CHECK(first.path == (std::vector<int>{2, 3}));
      const auto second = w.send(0, 1);
      CHECK(second.routed && second.traced && second.path == (std::vector<int>{2, 3}));
      const auto back = w.send(1, 0, 1024);
      CHECK(back.routed && back.traced && back.path == (std::vector<int>{3, 2}));
      CHECK(back.frames == 3 * 7 + 3);
      // Nobody signs for someone who didn't ask, and the frames are what they were without this.
      w.ask = false;
      const auto from = w.log.size();
      const auto quiet = w.send(0, 1);
      CHECK(quiet.routed && !quiet.traced && quiet.path.empty());
      for (auto i = from; i < w.log.size(); ++i) {
        const auto note = note_of(w.nodes[4]->link(), w.log[i].bytes);
        CHECK(!note.ask && !note.named);
      }
    }
    // Straight there is an answer too, and not the same as not knowing.
    auto near = crowd(3);
    near.link(0, 1);
    near.ask = true;
    const auto straight = near.send(0, 1);
    CHECK(straight.acknowledged && straight.traced && straight.path.empty());
    const auto again = near.send(0, 1);
    CHECK(again.routed && again.traced && again.path.empty());
    // Too weak to make a route. The message arrives, and nothing is claimed about its way.
    auto weak = crowd(2);
    weak.link(0, 1, -20);
    weak.ask = true;
    const auto unknown = weak.send(0, 1);
    CHECK(unknown.acknowledged && (!unknown.traced || unknown.path.size() == 1));
    // The radio on the route goes away, and the message shows the one that carried it in the end.
    auto lost = crowd(3);
    lost.ask = true;
    CHECK(lost.learn(0, 1).acknowledged);
    const auto before = lost.send(0, 1);
    CHECK(before.routed && before.path.size() == 1);
    lost.on[before.path[0]] = false;
    const auto after = lost.send(0, 1);
    CHECK(after.acknowledged && !after.routed);
    if (after.traced)
      CHECK(after.path.size() == 1 && after.path[0] != before.path[0]);
    // Radios with only a team's relay key sign as well.
    auto team = crowd(1);
    const auto relay = filled(0x11), secret = filled(0x22);
    for (const int n : {0, 1})
      CHECK(team.nodes[n]->link().set_chains(relay, 0, &secret, 0, filled(0x44)));
    CHECK(team.nodes[2]->link().set_chains(relay, 0, nullptr, 0, filled(0x44)));
    team.ask = true;
    CHECK(team.send(0, 1).path == std::vector<int>{2} &&
          team.send(0, 1).path == std::vector<int>{2});
  } else if (scenario == "traceprivate") {
    // What someone with the published keys can and can't learn from messages that ask.
    World w(5);
    w.link(0, 2);
    w.link(2, 3);
    w.link(3, 1);
    w.know(0, 1);
    w.ask = true;
    CHECK(w.send(0, 1).traced);
    const auto learned = w.log.size();
    CHECK(w.send(0, 1).routed && w.send(1, 0).routed);
    m::FrameLink stranger;
    stranger.seed(filled(1));
    CHECK(stranger.use_open_mode());
    m::RouteKey route{};
    std::set<std::uint32_t> names;
    unsigned signed_later = 0;
    for (std::size_t i = 0; i < w.log.size(); ++i) {
      const auto& bytes = w.log[i].bytes;
      const auto note = note_of(stranger, bytes);
      CHECK(note.kind != m::RouteKind::None && note.ask != note.named);
      if (note.kind == m::RouteKind::Answer)
        route = note.key;
      if (!note.named)
        continue;
      const bool full = note.names[1] != 0;
      CHECK(!note.names[2]);
      // The two people are never named, whatever the listener knows. The radios between them can be
      // recognized by someone who holds the route's key and already knows their IDs.
      c::Key path{};
      CHECK(m::path_key(route, bytes.data(), path));
      for (const auto name : note.names)
        for (const int person : {0, 1}) {
          std::uint32_t theirs = 0;
          CHECK(m::path_name(path, id(person), theirs) && name != theirs);
        }
      // Without the route's key, a later frame's names match nothing, not even an earlier frame's.
      if (i >= learned && full) {
        ++signed_later;
        for (const auto name : {note.names[0], note.names[1]})
          CHECK(names.insert(name).second);
        c::Key wrong{};
        CHECK(m::path_key(m::RouteKey{}, bytes.data(), wrong));
        for (const int n : {2, 3}) {
          std::uint32_t theirs = 0;
          CHECK(m::path_name(wrong, id(n), theirs) && theirs != note.names[0] &&
                theirs != note.names[1]);
        }
      }
    }
    CHECK(signed_later == 2);
  } else if (scenario == "tracenetwork") {
    // Forty radios at random. Every way shown must be one that radios could really have taken.
    unsigned acknowledged = 0, traced = 0, late = 0;
    for (std::uint32_t seed = 1; seed <= 3; ++seed) {
      constexpr int kNodes = 40;
      World w(kNodes);
      w.random = seed * 0x9e3779b9u;
      w.ask = true;
      std::vector<std::pair<double, double>> at;
      for (int i = 0; i < kNodes; ++i)
        at.push_back({w.next() % 1000 / 1000.0, w.next() % 1000 / 1000.0});
      for (int a = 0; a < kNodes; ++a)
        for (int b = a + 1; b < kNodes; ++b)
          if (std::hypot(at[a].first - at[b].first, at[a].second - at[b].second) < 0.3)
            w.link(a, b);
      for (int pair = 0; pair < 10; ++pair) {
        const int a = w.next() % kNodes, b = w.next() % kNodes;
        if (a == b)
          continue;
        w.know(a, b);
        for (int turn = 0; turn < 4; ++turn) {
          const auto from = turn % 2 ? b : a, to = turn % 2 ? a : b;
          const auto sent = w.send(from, to);
          acknowledged += sent.acknowledged;
          traced += sent.acknowledged && sent.traced;
          late += sent.acknowledged && sent.traced_late;
          if (!sent.traced)
            continue;
          int last = from;
          auto path = sent.path;
          path.push_back(to);
          for (const int n : path) {
            CHECK(n >= 0 && w.heard[last][n] != kNone && sent.senders.count(n));
            last = n;
          }
        }
      }
    }
    std::cerr << acknowledged << " acknowledged, " << traced << " with their way, " << late
              << " of them after the acknowledgment\n";
    CHECK(late * 10 < traced && traced * 4 >= acknowledged * 3);
  } else if (scenario == "private") {
    auto w = crowd(4);
    for (int i = 0; i < 3; ++i)
      CHECK(w.send(0, 1).acknowledged && w.send(1, 0).acknowledged);
    // Someone who was not there when the route was made, but holds the published keys.
    m::FrameLink stranger;
    stranger.seed(filled(1));
    CHECK(stranger.use_open_mode());
    std::set<std::uint32_t> labels;
    std::set<Bytes> frames;
    unsigned followed = 0, answered = 0;
    std::set<m::RouteKey> keys;
    for (const auto& sent : w.log) {
      CHECK(sent.bytes[0] == m::kRoutedFrameByte && sent.bytes.size() <= m::kMaxFrameBytes);
      const Bytes nonce(sent.bytes.begin() + 2, sent.bytes.begin() + 10);
      const auto note = note_of(stranger, sent.bytes);
      CHECK(note.kind != m::RouteKind::None);
      // Two frames never carry the same label, so frames can't be put together by it.
      const bool copy = !frames.insert(nonce).second;
      if (note.kind == m::RouteKind::Learn || !copy)
        if (note.label && note.kind != m::RouteKind::Answer)
          CHECK(labels.insert(note.label).second);
      followed += note.kind == m::RouteKind::Follow;
      if (note.kind == m::RouteKind::Answer && note.label) {
        ++answered;
        keys.insert(note.key);
      }
      // No node ID is readable, in the note or below the network's own key.
      m::Packet p{};
      CHECK(stranger.receive(sent.bytes.data(), sent.bytes.size(), p) == m::FrameResult::RelayOnly);
    }
    CHECK(followed && answered && !keys.empty() && keys.size() <= 2);
    // What is not between two people who know each other never has a route.
    const std::uint8_t text[] = "hello";
    m::Frame frame{};
    m::MessageKey key{};
    key.origin = id(0);
    key.boot = 9;
    key.sequence = ++w.sequence;
    CHECK(w.nodes[0]->enqueue(key, id(1), 0, text, 5, w.now, true));
    CHECK(w.nodes[0]->next_tx(w.now, frame) && frame.bytes[0] == m::kFrameByte);
    for (const auto to : {id(2), m::kBroadcast}) {
      auto fresh = crowd(1);
      CHECK(fresh.nodes[0]->enqueue(key, to, 0, text, 5, 0, true));
      CHECK(fresh.nodes[0]->next_tx(0, frame) && frame.bytes[0] == m::kFrameByte);
    }
  } else if (scenario == "forged") {
    // In Open mode a stranger can write any note. Changing the route in an answer gains nothing.
    World w(3);
    w.know(0, 1);
    const std::uint8_t text[] = "hello";
    m::MessageKey key{};
    key.origin = id(0);
    key.boot = 9;
    key.sequence = 1;
    m::Frame message{}, answer{};
    CHECK(w.nodes[0]->enqueue(key, id(1), 0, text, 5, 0, false) && w.nodes[0]->next_tx(0, message));
    w.nodes[0]->complete_tx(true, 0);
    CHECK(w.nodes[1]->receive(message.bytes.data(), message.size, 1));
    CHECK(w.nodes[1]->next_tx(500, answer) && answer.size == 61);
    m::FrameLink stranger;
    stranger.seed(filled(1));
    CHECK(stranger.use_open_mode());
    m::RouteNote note{};
    CHECK(stranger.route_note(answer.bytes.data(), answer.size, note));
    CHECK(note.kind == m::RouteKind::Answer && note.label);
    auto changed = answer;
    auto wrong = note;
    wrong.key[0] ^= 1;
    CHECK(stranger.replace_note(changed.bytes.data(), changed.size, wrong));
    CHECK(w.nodes[0]->receive(changed.bytes.data(), changed.size, 501));
    CHECK(w.nodes[0]->outgoing()[0].state == m::SendState::Acknowledged);
    CHECK(!w.nodes[0]->has_route(id(1), 501));
    // The real one still counts when it comes second, and a recording of it does not later.
    w.nodes[0]->receive(answer.bytes.data(), answer.size, 502);
    CHECK(w.nodes[0]->has_route(id(1), 502));
    const auto later = 502 + m::Mesh::kRouteMs;
    w.nodes[0]->receive(answer.bytes.data(), answer.size, later);
    CHECK(!w.nodes[0]->has_route(id(1), later));
    // Every changed bit is refused, the note's included.
    for (std::size_t i = 0; i < answer.size * 8; ++i) {
      if (i / 8 == m::kFrameHopsAt)
        continue;
      auto bad = answer;
      bad.bytes[i / 8] ^= 1 << i % 8;
      m::Packet p{};
      CHECK(w.nodes[2]->link().receive(bad.bytes.data(), bad.size, p) == m::FrameResult::Rejected);
    }
    // An open header can't be given a route, because then the route would have names.
    m::Packet open{};
    open.key = key;
    open.destination = id(1);
    open.count = 1;
    open.total = open.size = 5;
    open.route.kind = m::RouteKind::Learn;
    CHECK(!stranger.seal(open, message));
    // Changing the radio's settings forgets every route it carries, and messages still arrive.
    auto full = crowd(1);
    CHECK(full.learn(0, 1).acknowledged && full.send(0, 1).routed);
    full.nodes[2]->policy(true, m::ChannelSet{}, full.profile);
    CHECK(full.send(0, 1).acknowledged);
  } else if (scenario == "network" || scenario == "longnetwork") {
    // Networks of forty radios spread at random, with ten pairs of people writing back and forth.
    // The same traffic runs once with routes, and once with every link too weak to build one on,
    // which is what happened before routes.
    std::uint64_t airtime[2]{}, took[2]{};
    unsigned arrived[2]{}, routed = 0, messages = 0;
    const bool slow = scenario == "longnetwork";
    constexpr int kNodes = 40, kPairs = 10;
    const int turns = slow ? 4 : 8;
    // REAPER_NETWORKS runs more of them, for figures to quote.
    const char* more = std::getenv("REAPER_NETWORKS");
    const std::uint32_t networks = more ? std::atoi(more) : 1;
    for (std::uint32_t seed = 1; seed <= networks; ++seed)
      for (const int plain : {0, 1}) {
        World w(kNodes, slow ? m::kLongProfile : m::kFastProfile);
        w.random = seed * 0x9e3779b9u;
        std::vector<std::pair<double, double>> at;
        for (int i = 0; i < kNodes; ++i)
          at.push_back({w.next() % 1000 / 1000.0, w.next() % 1000 / 1000.0});
        for (int a = 0; a < kNodes; ++a)
          for (int b = a + 1; b < kNodes; ++b)
            if (std::hypot(at[a].first - at[b].first, at[a].second - at[b].second) < 0.3)
              w.link(a, b, plain ? -60 : kGood);
        // People who can reach each other at all, over at most three radios.
        std::vector<std::pair<int, int>> pairs;
        while (pairs.size() < kPairs) {
          const int a = w.next() % kNodes, b = w.next() % kNodes;
          std::vector<int> steps(kNodes, 99);
          steps[a] = 0;
          for (int round = 0; round < 4; ++round)
            for (int i = 0; i < kNodes; ++i)
              for (int k = 0; k < kNodes; ++k)
                if (w.heard[i][k] != kNone)
                  steps[k] = std::min(steps[k], steps[i] + 1);
          if (a == b || steps[b] > 4)
            continue;
          pairs.push_back({a, b});
          w.know(a, b);
        }
        for (int turn = 0; turn < turns; ++turn)
          for (const auto& [a, b] : pairs) {
            const auto sent = turn % 2 ? w.send(b, a) : w.send(a, b);
            arrived[plain] += sent.acknowledged;
            airtime[plain] += sent.airtime;
            took[plain] += sent.acknowledged ? sent.took : 0;
            routed += sent.routed;
            messages += !plain;
          }
      }
    for (const int plain : {0, 1})
      std::cerr << (plain ? "without" : "with") << " routes: " << arrived[plain] << " of "
                << messages << " acknowledged, " << took[plain] / arrived[plain] << " ms each, "
                << airtime[plain] / 1000 << " s on air\n";
    std::cerr << routed << " followed a route\n";
    // Long range is so slow that a busy network this size often loses the answer that makes a
    // route. Looking for one must not make anything worse there.
    CHECK(arrived[0] + 1 >= arrived[1] && airtime[0] * 100 < airtime[1] * (slow ? 110 : 75));
  } else {
    return 3;
  }
  std::cout << "ok " << scenario << '\n';
}
