#include "reaper/link_test.hpp"
#include <cstring>
#include <iostream>
#include <string>
namespace d = reaper::device;
namespace m = reaper::mesh;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
d::Text<75> id(unsigned n) {
  const auto value = "agent-A:" + std::to_string(n);
  d::Text<75> out{};
  out.assign(reinterpret_cast<const std::uint8_t*>(value.data()), value.size());
  return out;
}
bool is(const char* a, const char* b) {
  return a && !std::strcmp(a, b);
}
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  constexpr std::uint64_t kWalker = 1, kBase = 2;
  constexpr auto kLong = m::kLongProfile;
  d::LinkTest walker(kWalker, 10), base(kBase, 20);
  walker.policy(true, kLong, {}, 0);
  base.policy(true, kLong, {}, 0);
  const auto at_base = m::make_signal(-120, -40), at_walker = m::make_signal(-118, -30);
  m::Packet test{}, answer{};
  if (scenario == "answered") {
    auto result = walker.request(id(1), true, kBase, 1000);
    CHECK(is(result.state, "queued") && !result.reason && result.wait_ms == 5000);
    CHECK(walker.next_tx(1000, test) && m::valid_packet(test));
    CHECK(test.kind == m::PacketKind::LinkTest && test.size == 1 && !test.hops && !test.channel &&
          test.destination == kBase);
    CHECK(!walker.next_tx(1001, answer));  // One frame at a time, never repeated.
    walker.complete_tx(true, 1310);
    CHECK(is(walker.request(id(1), false, 0, 1311).state, "sent"));
    CHECK(base.receive(test, at_base, 1310));
    CHECK(base.next_tx(1320, answer) && m::valid_packet(answer));
    CHECK(answer.kind == m::PacketKind::LinkTestReply && answer.destination == kWalker &&
          answer.size == 12 && answer.bytes[11] == 5);
    base.complete_tx(true, 1670);
    CHECK(walker.receive(answer, at_walker, 1670));
    result = walker.request(id(1), false, 0, 1700);
    CHECK(is(result.state, "answered") && result.round_trip_ms == 360);
    CHECK(result.heard.rssi == 80 && result.heard.snr == 88 && result.reply.rssi == 82 &&
          result.reply.snr == 98);
    // The base asked for five seconds after its answer.
    CHECK(result.wait_ms == 4970);
    CHECK(is(walker.request(id(2), true, kBase, 6000).reason, "too-soon"));
    // Starting a finished test again reads it and sends nothing.
    CHECK(is(walker.request(id(1), true, kBase, 6700).state, "answered"));
    CHECK(!walker.next_tx(6700, test));
    CHECK(is(walker.request(id(2), true, kBase, 6700).state, "queued"));
    // Only the latest is kept.
    CHECK(is(walker.request(id(1), false, 0, 6701).state, "unknown"));
  } else if (scenario == "report") {
    // A repeater also says how it is, and only to those who ask.
    const d::Health health{86400, 1234, 87, 4120};
    base.health(&health);
    CHECK(is(walker.request(id(1), true, kBase, 0, true).state, "queued"));
    CHECK(walker.next_tx(0, test) && m::valid_packet(test) && test.bytes[0] == 2 && !test.hidden);
    walker.complete_tx(true, 310);
    CHECK(base.receive(test, at_base, 310) && base.next_tx(320, answer));
    CHECK(m::valid_packet(answer) && answer.size == m::kLinkReportBytes);
    base.complete_tx(true, 700);
    CHECK(walker.receive(answer, at_walker, 700));
    auto result = walker.request(id(1), false, 0, 701);
    CHECK(is(result.state, "answered") && result.detailed && result.health.uptime_s == 86400 &&
          result.health.forwarded == 1234 && result.health.percent == 87 &&
          result.health.millivolts == 4120);
    // A plain test gets a plain answer, and nothing is left over from the one before.
    CHECK(is(walker.request(id(2), true, kBase, 10000).state, "queued"));
    CHECK(walker.next_tx(10000, test) && test.bytes[0] == 1);
    walker.complete_tx(true, 10310);
    CHECK(base.receive(test, at_base, 10310) && base.next_tx(10320, answer) &&
          answer.size == m::kLinkReplyBytes);
    base.complete_tx(true, 10700);
    CHECK(walker.receive(answer, at_walker, 10700));
    CHECK(!walker.request(id(2), false, 0, 10701).detailed);
    // Any other radio answers without it, and a battery nobody can measure is unknown.
    base.health(nullptr);
    CHECK(is(walker.request(id(3), true, kBase, 20000, true).state, "queued"));
    CHECK(walker.next_tx(20000, test));
    walker.complete_tx(true, 20310);
    CHECK(base.receive(test, at_base, 20310) && base.next_tx(20320, answer) &&
          answer.size == m::kLinkReplyBytes && m::valid_packet(answer));
    base.complete_tx(true, 20700);
    CHECK(walker.receive(answer, at_walker, 20700) &&
          !walker.request(id(3), false, 0, 20701).detailed);
    const d::Health unknown{5, 0, -1, -1};
    base.health(&unknown);
    CHECK(is(walker.request(id(4), true, kBase, 30000, true).state, "queued"));
    CHECK(walker.next_tx(30000, test));
    walker.complete_tx(true, 30310);
    CHECK(base.receive(test, at_base, 30310) && base.next_tx(30320, answer));
    CHECK(walker.receive(answer, at_walker, 30700));
    result = walker.request(id(4), false, 0, 30701);
    CHECK(result.detailed && result.health.percent < 0 && !result.health.millivolts);
  } else if (scenario == "lost") {
    CHECK(is(walker.request(id(1), true, kBase, 0).state, "queued"));
    CHECK(is(walker.request(id(2), true, kBase, 1).reason, "busy"));
    CHECK(walker.next_tx(0, test));
    walker.complete_tx(true, 310);
    walker.policy(true, kLong, {}, 3400);
    CHECK(is(walker.request(id(1), false, 0, 3400).state, "sent"));
    CHECK(base.receive(test, at_base, 310) && base.next_tx(310, answer));
    // An answer to another test, or from another board, does not count.
    auto wrong = answer;
    wrong.bytes[5] ^= 1;
    CHECK(!walker.receive(wrong, at_walker, 3400));
    wrong = answer;
    wrong.key.origin = 3;
    CHECK(!walker.receive(wrong, at_walker, 3400));
    walker.policy(true, kLong, {}, 3700);
    const auto result = walker.request(id(1), false, 0, 3700);
    CHECK(is(result.state, "lost") && is(result.reason, "no-answer"));
    CHECK(!walker.receive(answer, at_walker, 3701));  // Too late.
    CHECK(is(walker.request(id(1), false, 0, 3701).state, "lost"));
    // A test that never got onto the air says so.
    CHECK(is(walker.request(id(2), true, kBase, 6000).state, "queued"));
    CHECK(walker.next_tx(6000, test));
    walker.complete_tx(false, 6001);
    CHECK(is(walker.request(id(2), false, 0, 6001).reason, "send-failed"));
    CHECK(is(walker.request(id(3), true, kBase, 12000).state, "queued"));
    walker.policy(true, kLong, {}, 17000);
    CHECK(is(walker.request(id(3), false, 0, 17000).reason, "send-failed") &&
          !walker.next_tx(17000, test));
  } else if (scenario == "limits") {
    // Refusals, each with its reason.
    CHECK(is(walker.request(id(1), true, 0, 0).reason, "invalid-destination"));
    CHECK(is(walker.request(id(1), true, kWalker, 0).reason, "invalid-destination"));
    CHECK(is(walker.request(id(1), true, m::kBroadcast, 0).reason, "invalid-destination"));
    walker.policy(true, kLong, {800, 0, 0}, 0);
    auto result = walker.request(id(1), true, kBase, 0);
    CHECK(is(result.reason, "too-soon") && result.wait_ms == 800);
    walker.policy(false, kLong, {}, 0);
    CHECK(is(walker.request(id(1), true, kBase, 0).reason, "blocked"));
    CHECK(is(walker.request(id(1), false, 0, 0).state, "unknown"));
    // A radio change ends a test in progress.
    walker.policy(true, kLong, {}, 0);
    CHECK(is(walker.request(id(1), true, kBase, 0).state, "queued"));
    walker.policy(true, m::kFastProfile, {}, 1);
    CHECK(is(walker.request(id(1), false, 0, 1).reason, "radio-config-changed"));
    // The answering board: one answer per tester per interval, repeats ignored, never without
    // airtime, and it tells the tester when it can answer again.
    m::Packet from{};
    from.kind = m::PacketKind::LinkTest;
    from.key = {kWalker, 10, 1};
    from.destination = kBase;
    from.count = 1;
    from.size = from.total = from.bytes[0] = 1;
    CHECK(m::valid_packet(from));
    base.policy(true, kLong, {0, 100, 0}, 0);
    CHECK(!base.receive(from, at_base, 0));
    base.policy(true, kLong, {0, 0, 35001}, 0);
    CHECK(base.receive(from, at_base, 0) && base.next_tx(0, answer) && answer.bytes[11] == 36);
    base.complete_tx(true, 350);
    CHECK(!base.receive(from, at_base, 5000));
    from.key.sequence = 2;
    CHECK(!base.receive(from, at_base, 3000) && base.receive(from, at_base, 5000));
    base.policy(true, kLong, {}, 8000);  // It could not get on the air in time.
    CHECK(!base.next_tx(8000, answer));
    for (std::uint64_t other = 10; other < 30; ++other) {
      from.key = {other, 1, 1};
      const bool taken = base.receive(from, at_base, 9000);
      CHECK(taken == (other < 18));
      if (taken) {
        CHECK(base.next_tx(9000, answer));
        base.complete_tx(true, 9000);
      }
    }
    from.key = {40, 1, 1};
    from.destination = 3;
    CHECK(!base.receive(from, at_base, 20000));
    base.policy(false, kLong, {}, 20000);
    from.destination = kBase;
    CHECK(!base.receive(from, at_base, 20000));
    // Malformed frames.
    from.hops = 1;
    CHECK(!m::valid_packet(from));
    from.hops = 0;
    from.destination = m::kBroadcast;
    CHECK(!m::valid_packet(from));
    from.destination = kBase;
    from.bytes[0] = 3;
    CHECK(!m::valid_packet(from));
    answer.size = answer.total = 11;
    CHECK(!m::valid_packet(answer));
  } else
    return 3;
  std::cout << "ok " << scenario << '\n';
}
