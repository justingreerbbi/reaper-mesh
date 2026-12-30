#include "reaper/regional.hpp"
#include <cstring>
#include <limits>
namespace reaper::mesh {
std::uint8_t preset_id(const std::uint8_t* name, std::size_t size) {
  for (const auto id : {kFastProfile, kLongProfile}) {
    const char* known = preset_name(id);
    if (size == std::strlen(known) && !std::memcmp(name, known, size))
      return id;
  }
  return 0;
}
std::uint32_t airtime_us(std::size_t size, const RegionalProfile& p) {
  if (!size || size > 255 || p.spreading_factor < 7 || p.spreading_factor > 12 ||
      (p.bandwidth_hz != 62500 && p.bandwidth_hz != 125000 && p.bandwidth_hz != 250000 &&
       p.bandwidth_hz != 500000) ||
      p.coding_rate < 1 || p.coding_rate > 4 || p.preamble < 6 || p.preamble > 65500)
    return 0;
  const auto sf = p.spreading_factor;
  const bool low_rate = (std::uint64_t(1) << sf) * 1000000 / p.bandwidth_hz >= 16000;
  const int numerator = static_cast<int>(8 * size) - 4 * sf + 28 + 16;
  const int denominator = 4 * (sf - (low_rate ? 2 : 0));
  const auto symbols =
      8 + (numerator > 0 ? (numerator + denominator - 1) / denominator * (p.coding_rate + 4) : 0);
  const std::uint64_t quarter_symbols = 4 * (p.preamble + symbols) + 17;
  const std::uint64_t numerator_us = quarter_symbols * (std::uint64_t(1) << sf) * 1000000;
  const auto denominator_us = std::uint64_t(4) * p.bandwidth_hz;
  return static_cast<std::uint32_t>((numerator_us + denominator_us - 1) / denominator_us);
}
bool AirtimeBudget::update(std::uint64_t now) {
  if (now < time_)
    return false;
  const auto elapsed = now - time_;
  time_ = now;
  if (elapsed >= burst_ / rate_ || elapsed * rate_ >= burst_ - tokens_)
    tokens_ = burst_;
  else
    tokens_ += static_cast<std::uint32_t>(elapsed) * rate_;
  return true;
}
void AirtimeBudget::boost(bool on) {
  burst_ = on ? kBoostBurstUs : kBurstUs;
  rate_ = on ? kBoostRate : kRate;
  if (tokens_ > burst_)
    tokens_ = burst_;
}
std::uint32_t AirtimeBudget::wait_ms(std::uint64_t now, std::uint32_t cost) {
  if (!update(now) || cost > burst_)
    return std::numeric_limits<std::uint32_t>::max();
  return cost <= tokens_ ? 0 : (cost - tokens_ + rate_ - 1) / rate_;
}
bool AirtimeBudget::reserve(std::uint64_t now, std::uint32_t cost) {
  if (!update(now) || !cost || cost > tokens_)
    return false;
  tokens_ -= cost;
  return true;
}
std::uint32_t AirtimeBudget::available(std::uint64_t now) {
  return update(now) ? tokens_ : 0;
}
}  // namespace reaper::mesh
