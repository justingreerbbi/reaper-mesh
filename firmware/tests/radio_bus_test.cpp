// Runs a board's real radio_bus.cpp: after any failure, the next reset must be able to start again.
#include "radio_bus.hpp"
#include "bus_fake.hpp"
#include <array>
#include <iostream>
#include <string>
bool tbeam_power_ready = true;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  RadioBus bus;
  std::array<std::uint8_t, 4> tx{0x12, 1, 2, 3}, rx{};
  const auto send = [&] { return bus.transfer(tx.data(), rx.data(), tx.size()); };
  CHECK(!bus.reset());  // Not begun.
  CHECK(bus.begin() && bus.reset() && send() && bus.last_command() == 0x12);
  if (scenario == "late") {
    // The answer comes after the 20 ms limit. Its memory still belongs to the SPI driver, so
    // nothing else may be sent until it has come back.
    fake::late = true;
    CHECK(!send());
    const auto queued = fake::queued;
    CHECK(!bus.ready(20) && !send() && !bus.reset() && !send() && fake::in_flight);
    CHECK(fake::queued == queued && !fake::level[REAPER_RADIO_RESET_PIN]);
    fake::late = false;
    CHECK(!send());  // Only a reset starts again.
    CHECK(bus.reset() && !fake::in_flight && fake::level[REAPER_RADIO_RESET_PIN]);
    CHECK(send() && send() && fake::queued == queued + 2);
  } else if (scenario == "refused") {
    fake::refuse = true;
    CHECK(!send() && !bus.ready(20));
    fake::refuse = false;
    CHECK(!send() && bus.reset() && send());
    // A transfer that came back broken was still handed back.
    fake::broken = true;
    CHECK(!send() && !fake::in_flight);
    fake::broken = false;
    CHECK(!send() && bus.reset() && send());
  } else if (scenario == "busy") {
    // An SX1262 that holds BUSY.
    fake::busy = true;
    CHECK(!bus.ready(20) && !bus.reset() && !send());
    fake::busy = false;
    CHECK(!bus.ready(20) && bus.reset() && send());
  } else
    return 3;
  std::cout << "ok " << scenario << '\n';
}
