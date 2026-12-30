#include "reaper/regional.hpp"
#include <cstring>
#include <iostream>
#include <limits>
namespace m = reaper::mesh;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
int main() {
  CHECK(m::airtime_us(214) == 84544);
  CHECK(m::airtime_us(54) == 25664);
  CHECK(m::airtime_us(0) == 0 && m::airtime_us(256) == 0);
  auto slow = m::kUs915Lab1;
  slow.spreading_factor = 12;
  slow.bandwidth_hz = 125000;
  CHECK(m::airtime_us(214, slow) > 7000000);
  slow.bandwidth_hz = 123;
  CHECK(m::airtime_us(214, slow) == 0);
  m::AirtimeBudget budget;
  // Three rounds of the longest message on Long range fit the 20-second burst.
  const auto& range = m::radio_profile(m::kLongProfile);
  CHECK(range.spreading_factor == 11 && range.bandwidth_hz == 500000);
  CHECK(m::airtime_ms(218, range) == 968 && m::airtime_ms(218, m::kUs915Lab1) == 86);
  for (unsigned round = 0; round < 3; ++round) {
    for (unsigned i = 0; i < 6; ++i)
      CHECK(budget.reserve(0, m::airtime_us(218, range)));
    CHECK(budget.reserve(0, m::airtime_us(58 + 64, range)));
  }
  // Then 10% of the time, 100 us for each ms.
  const auto left = budget.available(0);
  CHECK(left < 3000000 && budget.available(1000) == left + 100000);
  CHECK(budget.wait_ms(1000, left + 100000) == 0 && budget.wait_ms(1000, left + 200000) == 1000);
  CHECK(budget.wait_ms(1000, 20000001) == std::numeric_limits<std::uint32_t>::max());
  CHECK(!budget.reserve(999, 1));
  CHECK(budget.available(200000) == 20000000);
  // Boost keeps the 1% the SX1276 datasheet allows at +20 dBm.
  budget.boost(true);
  CHECK(budget.available(200000) == 1000000);
  CHECK(budget.reserve(200000, 1000000) && !budget.reserve(200000, 1));
  CHECK(budget.available(201000) == 10000);
  const auto end = std::numeric_limits<std::uint64_t>::max();
  CHECK(budget.available(end) == 1000000);
  CHECK(budget.reserve(end, 1000000) && !budget.reserve(end, 1));
  // Presets by name, and nothing else.
  const auto preset = [](const char* name) {
    return m::preset_id(reinterpret_cast<const std::uint8_t*>(name), std::strlen(name));
  };
  CHECK(preset("US915_LAB1") == m::kFastProfile && preset("US915_LONG1") == m::kLongProfile);
  CHECK(!preset("US915_LONG") && !preset("") && m::kDefaultProfile == m::kLongProfile);
  std::cout << "ok regional\n";
}
