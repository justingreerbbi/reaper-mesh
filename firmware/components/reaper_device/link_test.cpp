#include "reaper/link_test.hpp"
#include <algorithm>
#include <cstring>
namespace reaper::device {
namespace {
std::uint32_t read32(const std::uint8_t* p) {
  return std::uint32_t(p[0]) | std::uint32_t(p[1]) << 8 | std::uint32_t(p[2]) << 16 |
         std::uint32_t(p[3]) << 24;
}
void write32(std::uint8_t* p, std::uint32_t n) {
  for (unsigned i = 0; i < 4; ++i)
    p[i] = static_cast<std::uint8_t>(n >> (i * 8));
}
bool same(const Text<75>& a, const Text<75>& b) {
  return a.length == b.length && !std::memcmp(a.bytes.data(), b.bytes.data(), a.length);
}
}  // namespace
// The other board may first have to let a frame finish, then send its answer.
std::uint32_t LinkTest::answer_timeout() const {
  const auto& radio = mesh::radio_profile(profile_);
  return 2 * mesh::airtime_ms(mesh::kMaxPacketBytes, radio) +
         mesh::airtime_ms(detail_ ? mesh::kLinkReportFrameBytes : mesh::kLinkReplyFrameBytes,
                          radio) +
         1000;
}
std::uint32_t LinkTest::wait(std::uint64_t now) const {
  const std::uint64_t spacing = next_ > now ? next_ - now : 0;
  return std::max(std::min<std::uint32_t>(airtime_.test, 600000),
                  static_cast<std::uint32_t>(std::min<std::uint64_t>(spacing, 600000)));
}
void LinkTest::quiesce() {
  if (state_ == State::Queued || state_ == State::Sent) {
    state_ = State::Failed;
    reason_ = "radio-config-changed";
  }
  owed_ = false;
}
void LinkTest::policy(bool may_transmit, std::uint8_t profile, const Airtime& airtime,
                      std::uint64_t now, bool strangers) {
  strangers_ = strangers;
  if (may_transmit != allowed_ || profile != profile_)
    quiesce();
  allowed_ = may_transmit;
  profile_ = profile;
  airtime_ = airtime;
  if (state_ == State::Queued && now >= deadline_) {
    state_ = State::Failed;
    reason_ = "send-failed";
  } else if (state_ == State::Sent && now >= deadline_) {
    state_ = State::Lost;
    reason_ = "no-answer";
  }
  if (owed_ && now >= answer_until_)
    owed_ = false;
}
LinkTestResult LinkTest::request(const Text<75>& id, bool start, std::uint64_t destination,
                                 std::uint64_t now, bool detail) {
  if (state_ != State::None && same(id, id_)) {
    static constexpr const char* kNames[] = {"unknown",  "queued", "sent",
                                             "answered", "lost",   "failed"};
    LinkTestResult result{kNames[static_cast<unsigned>(state_)], reason_, wait(now)};
    if (state_ == State::Answered) {
      result.round_trip_ms = round_trip_;
      result.heard = heard_;
      result.reply = reply_;
      result.detailed = detailed_;
      result.health = theirs_;
    }
    return result;
  }
  if (!start)
    return {"unknown", nullptr, wait(now)};
  const auto rejected = [&](const char* why) { return LinkTestResult{"rejected", why, wait(now)}; };
  if (!destination || destination == mesh::kBroadcast || destination == node_)
    return rejected("invalid-destination");
  if (!allowed_ || sequence_ == 0xffffffff)
    return rejected("blocked");
  if (state_ == State::Queued || state_ == State::Sent || flight_ == Flight::Test)
    return rejected("busy");
  if (wait(now))
    return rejected("too-soon");
  id_ = id;
  state_ = State::Queued;
  reason_ = nullptr;
  destination_ = destination;
  detail_ = detail;
  detailed_ = false;
  theirs_ = {};
  ++sequence_;
  deadline_ = now + mesh::radio_timing(profile_).test_interval_ms;
  next_ = deadline_;
  return request(id, false, destination, now);
}
bool LinkTest::receive(const mesh::Packet& packet, const mesh::Signal& signal, std::uint64_t now) {
  if (!mesh::valid_packet(packet) || packet.destination != node_ || packet.key.origin == node_)
    return false;
  if (packet.kind == mesh::PacketKind::LinkTestReply) {
    if (state_ != State::Sent || now >= deadline_ || packet.key.origin != destination_ ||
        packet.hidden != hidden_ || read32(packet.bytes.data() + 1) != boot_ ||
        read32(packet.bytes.data() + 5) != sequence_)
      return false;
    state_ = State::Answered;
    round_trip_ = static_cast<std::uint32_t>(now - sent_);
    heard_ = {packet.bytes[9], packet.bytes[10]};
    reply_ = signal;
    if (packet.bytes[0] == 2) {
      detailed_ = true;
      const auto* extra = packet.bytes.data() + mesh::kLinkReplyBytes;
      theirs_ = {read32(extra + 2), read32(extra + 6), extra[0] > 100 ? -1 : extra[0],
                 extra[1] * 20};
    }
    next_ = std::max(next_, now + std::uint64_t(packet.bytes[11]) * 1000);
    return true;
  }
  if (packet.kind != mesh::PacketKind::LinkTest || (!packet.hidden && !strangers_) || !allowed_ ||
      owed_ || airtime_.answer || flight_ == Flight::Answer)
    return false;
  // One answer per tester per interval, with some slack for the difference in arrival times.
  Tester* slot = nullptr;
  for (auto& tester : testers_) {
    if (tester.origin == packet.key.origin) {
      if (now < tester.again ||
          (tester.boot == packet.key.boot && packet.key.sequence <= tester.sequence))
        return false;
      slot = &tester;
      break;
    }
    if (now >= tester.again && (!slot || tester.again < slot->again))
      slot = &tester;
  }
  if (!slot)
    return false;
  const auto& timing = mesh::radio_timing(profile_);
  *slot = {packet.key.origin, now + timing.test_interval_ms * 3 / 4, packet.key.boot,
           packet.key.sequence};
  answer_ = {};
  answer_.kind = mesh::PacketKind::LinkTestReply;
  answer_.destination = packet.key.origin;
  answer_.hidden = packet.hidden;
  answer_.count = 1;
  answer_.size = answer_.total = mesh::kLinkReplyBytes;
  answer_.bytes[0] = 1;
  write32(answer_.bytes.data() + 1, packet.key.boot);
  write32(answer_.bytes.data() + 5, packet.key.sequence);
  answer_.bytes[9] = signal.rssi;
  answer_.bytes[10] = signal.snr;
  if (packet.bytes[0] == 2 && health_) {
    answer_.bytes[0] = 2;
    answer_.size = answer_.total = mesh::kLinkReportBytes;
    auto* extra = answer_.bytes.data() + mesh::kLinkReplyBytes;
    extra[0] = health_->percent < 0 || health_->percent > 100 ? 255 : health_->percent;
    extra[1] = health_->millivolts <= 0 ? 0 : std::min(health_->millivolts / 20, 255);
    write32(extra + 2, health_->uptime_s);
    write32(extra + 6, health_->forwarded);
  }
  answer_until_ =
      now + 2 * mesh::airtime_ms(mesh::kMaxPacketBytes, mesh::radio_profile(profile_)) + 500;
  owed_ = true;
  return true;
}
bool LinkTest::next_tx(std::uint64_t now, mesh::Packet& out, const mesh::AddressBook* known) {
  if (!allowed_ || flight_ != Flight::None)
    return false;
  if (owed_ && now < answer_until_ && answer_sequence_ != 0xffffffff) {
    out = answer_;
    out.key = {node_, boot_, ++answer_sequence_};
    // Whole seconds until this board can answer again, so the tester paces itself by both boards.
    const auto next = std::max(airtime_.next_answer, mesh::radio_timing(profile_).test_interval_ms);
    out.bytes[11] = static_cast<std::uint8_t>(
        std::min<std::uint32_t>(next / 1000 + (next % 1000 ? 1 : 0), 255));
    owed_ = false;
    flight_ = Flight::Answer;
    flight_deadline_ = answer_until_;
    return true;
  }
  if (state_ != State::Queued || now >= deadline_)
    return false;
  out = {};
  out.kind = mesh::PacketKind::LinkTest;
  out.key = {node_, boot_, sequence_};
  out.destination = destination_;
  // Asking a repeater goes in the open. After a restart it holds nobody's address key, and it has
  // no app to give it one.
  out.hidden = hidden_ = !detail_ && known && known->has_peer(destination_);
  out.count = 1;
  out.size = out.total = 1;
  out.bytes[0] = detail_ ? 2 : 1;
  flight_ = Flight::Test;
  flight_deadline_ = deadline_;
  return true;
}
void LinkTest::complete_tx(bool success, std::uint64_t now) {
  if (flight_ == Flight::Test && state_ == State::Queued) {
    if (success) {
      state_ = State::Sent;
      sent_ = now;
      deadline_ = now + answer_timeout();
    } else {
      state_ = State::Failed;
      reason_ = "send-failed";
    }
  }
  flight_ = Flight::None;
}
}  // namespace reaper::device
