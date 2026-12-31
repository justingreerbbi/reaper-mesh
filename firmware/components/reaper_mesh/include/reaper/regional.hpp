#pragma once
#include "reaper/radio_packet.hpp"
#include <cstdint>
namespace reaper::mesh {
struct RegionalProfile {
  std::uint32_t frequency_hz = 915000000;
  std::uint32_t bandwidth_hz = 500000;
  std::uint8_t spreading_factor = 7, coding_rate = 1, max_power_dbm = 22;
  std::uint16_t preamble = 8;
  std::uint8_t sync_word = 0x52;
};
// The two presets (D66), which differ only in spreading factor. SF11 at 500 kHz hears about 12 dB
// weaker signals than SF7 and takes about ten times as long on air.
inline constexpr RegionalProfile kUs915Lab1{};
// Its preamble is long enough for a radio that also listens to other networks to find it (D75).
inline constexpr RegionalProfile kUs915Long1{915000000, 500000, 11, 1, 22, 24};
// The preset as settings and stored records hold it.
inline constexpr std::uint8_t kFastProfile = 1, kLongProfile = 2, kDefaultProfile = kLongProfile;
constexpr bool valid_profile(std::uint8_t id) {
  return id == kFastProfile || id == kLongProfile;
}
constexpr const RegionalProfile& radio_profile(std::uint8_t id) {
  return id == kFastProfile ? kUs915Lab1 : kUs915Long1;
}
constexpr const char* preset_name(std::uint8_t id) {
  return id == kFastProfile ? "US915_LAB1" : "US915_LONG1";
}
// How many radios may pass a message on (D89). Fewer on Long range, where the way there and back
// takes so long that over more of them a sender tries again before the answer can arrive.
constexpr std::uint8_t hop_limit(std::uint8_t id) {
  return id == kFastProfile ? kMaxHops : 5;
}
// Zero for a name this firmware does not know.
std::uint8_t preset_id(const std::uint8_t* name, std::size_t size);
// Every wait that depends on how long a frame is on air. A full frame takes 86 ms on Fast and
// 968 ms on Long range.
struct Timing {
  std::uint32_t jitter_ms = 100;          // Longest random wait before a relay forwards a frame.
  std::uint32_t gap_slack_ms = 50;        // For polling and the channel check, between fragments.
  std::uint32_t ack_ms = 1000;            // Shortest time between ACKs of one message.
  std::uint32_t reassembly_ms = 20000;    // For all fragments, over all rounds.
  std::uint32_t complete_ms = 120000;     // A finished message still answers repeats this long.
  std::uint32_t retry_ms = 4000;          // Wait for an ACK before another round, plus
  std::uint32_t retry_airtimes = 0;       // this many airtimes of the last fragment sent.
  std::uint32_t deadline_ms = 60000;      // For a whole message.
  std::uint32_t pending_ms = 10000;       // For one frame to get airtime and a quiet channel.
  std::uint32_t test_interval_ms = 2000;  // Shortest time between link tests.
  std::uint32_t stalled_ms = 5000;        // Without a new fragment, a message can lose its place.
};
inline constexpr Timing kFastTiming{};
inline constexpr Timing kLongTiming{200, 150,    4000,  120000, 120000, 4000,
                                    8,   180000, 30000, 5000,   20000};
constexpr const Timing& radio_timing(std::uint8_t id) {
  return id == kFastProfile ? kFastTiming : kLongTiming;
}
// Transmit power levels: Low is the radio's minimum, High its maximum, Medium halfway between
// them in dBm, rounded up.
enum class TxLevel : std::uint8_t { Low, Medium, High };
constexpr int tx_level_dbm(TxLevel level, int min_dbm, int max_dbm) {
  return level == TxLevel::Low    ? min_dbm
         : level == TxLevel::High ? max_dbm
                                  : min_dbm + (max_dbm - min_dbm + 1) / 2;
}
// Rounded up in microseconds, explicit header, CRC on, non-inverted IQ.
std::uint32_t airtime_us(std::size_t packet_bytes, const RegionalProfile& = kUs915Lab1);
// In milliseconds, rounded up.
inline std::uint32_t airtime_ms(std::size_t packet_bytes, const RegionalProfile& profile) {
  return (airtime_us(packet_bytes, profile) + 999) / 1000;
}
// Project courtesy budget (D66), not a claim of regional compliance: 10% of the time with a
// 20-second burst, which fits three rounds of the longest message on Long range. Charge all
// original/relay/retry/ACK transmissions equally. Boost keeps 1% and one second, because the
// SX1276 datasheet allows +20 dBm for only 1% of the time.
class AirtimeBudget {
 public:
  static constexpr std::uint32_t kBurstUs = 20000000, kRate = 100;  // Rate in us per ms.
  static constexpr std::uint32_t kBoostBurstUs = 1000000, kBoostRate = 10;
  void boost(bool);
  bool reserve(std::uint64_t now_ms, std::uint32_t airtime_us);
  // How long until reserve() would accept this; UINT32_MAX if it never will.
  std::uint32_t wait_ms(std::uint64_t now_ms, std::uint32_t airtime_us);
  std::uint32_t available(std::uint64_t now_ms);

 private:
  std::uint64_t time_ = 0;
  std::uint32_t burst_ = kBurstUs, rate_ = kRate, tokens_ = kBurstUs;
  bool update(std::uint64_t now_ms);
};
}  // namespace reaper::mesh
