#pragma once
namespace reaper::board {
// The owner confirmed this RAK4631 is the US/915 MHz model with a LoRa antenna on its LoRa
// connector (2026-12-10). This is a development-unit fact, not validation of other units or a
// compliance claim.
inline constexpr bool kUsBandOwnerConfirmed = true;
inline constexpr bool kAntennaVerified = true;
}  // namespace reaper::board
