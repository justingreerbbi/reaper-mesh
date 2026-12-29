#pragma once
namespace reaper::board {
// The owner confirmed this WiFi LoRa 32 V4 is the 915 MHz model with a 915 MHz antenna attached
// (2026-12-29). This is a development-unit fact, not validation of other units or a compliance
// claim. The front-end amplifier must never transmit without an antenna.
inline constexpr bool kUsBandOwnerConfirmed = true;
inline constexpr bool kAntennaVerified = true;
}  // namespace reaper::board
