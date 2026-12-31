#pragma once
#include "reaper/address_book.hpp"
#include "reaper/configuration.hpp"
#include "reaper/radio_packet.hpp"
#include "reaper/regional.hpp"
namespace reaper::device {
// How a repeater is doing (D90): what its owner would otherwise have to climb up to find out.
struct Health {
  std::uint32_t uptime_s = 0, forwarded = 0;  // Since it last started. Frames, not messages.
  int percent = -1;                           // Negative when the board can't measure it.
  int millivolts = 0;                         // Zero or less when unknown.
};
struct LinkTestResult {
  const char* state = "unknown";
  const char* reason = nullptr;
  std::uint32_t wait_ms = 0, round_trip_ms = 0;
  mesh::Signal heard{}, reply{};  // Set only when answered.
  // Set when the test asked how the other board is and it is a repeater.
  bool detailed = false;
  Health health{};
};
// One test frame to one node, answered with how well it was heard (D66): the base of the field
// test. Tests and answers never enter the message queue or an inbox, and are never relayed or
// repeated. A board answers without an agent attached, at a limited rate, but only people it knows
// or, if `strangers` is set, anyone on its network.
class LinkTest {
 public:
  LinkTest(std::uint64_t node, std::uint32_t boot) : node_(node), boot_(boot) {}
  // Milliseconds until this board's airtime limit allows a test, an answer, and another answer
  // after that one.
  struct Airtime {
    std::uint32_t test = 0, answer = 0, next_answer = 0;
  };
  // Call every tick.
  void policy(bool may_transmit, std::uint8_t profile, const Airtime&, std::uint64_t now,
              bool strangers = true);
  // What a repeater tells those who ask. Null on any other radio, which answers without it.
  void health(const Health* value) { health_ = value; }
  // Cancels everything: the radio is being set up again.
  void quiesce();
  LinkTestResult request(const Text<75>& id, bool start, std::uint64_t destination,
                         std::uint64_t now, bool detail = false);
  bool receive(const mesh::Packet&, const mesh::Signal&, std::uint64_t now);
  // A test for someone in the address book is hidden, and so is the answer to one.
  bool next_tx(std::uint64_t now, mesh::Packet&, const mesh::AddressBook* = nullptr);
  void complete_tx(bool success, std::uint64_t now);
  std::uint64_t flight_deadline() const { return flight_deadline_; }

 private:
  enum class State : std::uint8_t { None, Queued, Sent, Answered, Lost, Failed };
  struct Tester {
    std::uint64_t origin = 0, again = 0;
    std::uint32_t boot = 0, sequence = 0;
  };
  std::uint64_t node_;
  std::uint32_t boot_ = 0, sequence_ = 0;
  bool allowed_ = false, strangers_ = true, hidden_ = false;
  std::uint8_t profile_ = mesh::kDefaultProfile;
  Airtime airtime_{};
  // The latest test this board sent.
  Text<75> id_{};
  State state_ = State::None;
  const char* reason_ = nullptr;
  std::uint64_t destination_ = 0, deadline_ = 0, sent_ = 0, next_ = 0;
  std::uint32_t round_trip_ = 0;
  mesh::Signal heard_{}, reply_{};
  bool detail_ = false, detailed_ = false;
  Health theirs_{};
  const Health* health_ = nullptr;
  // The answer this board owes, and who has tested it lately.
  bool owed_ = false;
  mesh::Packet answer_{};
  std::uint64_t answer_until_ = 0;
  std::uint32_t answer_sequence_ = 0;
  std::array<Tester, 8> testers_{};
  enum class Flight : std::uint8_t { None, Test, Answer } flight_ = Flight::None;
  std::uint64_t flight_deadline_ = 0;
  std::uint32_t wait(std::uint64_t now) const;
  std::uint32_t answer_timeout() const;
};
}  // namespace reaper::device
