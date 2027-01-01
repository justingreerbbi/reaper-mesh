# Radio and channel configuration v1

Base configuration schema 1 remains compatible. Welcome feature bit 4, radioSchema 1 and maxChannels 8 advertise this
optional extension. Configure/snapshot/event append radioMode, txLevel, relay, channels and preset in that order, then
`channelIds` ([channel IDs](#channel-ids)) and `txBoost` ([transmit power](#transmit-power)). A configure request
supplies all of them or none. Missing radio fields preserve existing radio/channel values; changing the operating
region away from US forces requested mode off. Older agents can keep editing label/region without resetting newer
settings.

Modes are off, receive and mesh. Transmit power is a level, described [below](#transmit-power). Relay is a boolean.
Preset is `US915_LONG1` or `US915_LAB1`, described [below](#presets); EU transmit profiles are not implemented.
Persisting mode mesh does not itself prove the hardware is enabled; the board adapter must separately enforce region,
board/antenna and driver readiness.

## Presets

Since firmware `v0.13.0` (D66) a board has two radio settings, and boards hear each other only on the
same one. The apps call them Long range and Fast.

| | Long range, `US915_LONG1` (default) | Fast, `US915_LAB1` |
| --- | ---: | ---: |
| Spreading factor | 11 | 7 |
| Airtime of a full frame (218 bytes) | 968 ms | 86 ms |
| Airtime of a link test (59 bytes) | 374 ms | 28 ms |
| Radios a message can pass through (D89) | 5 | 7 |
| Longest wait for a delivery | 180 s | 60 s |
| Shortest time between link tests | 5 s | 2 s |

Both use 915.0 MHz, 500 kHz bandwidth and coding rate 4/5. By Semtech's figures SF11 is received about
10 dB weaker than SF7, which in open air is about three times the distance. That is a calculation, not a
measurement on these boards. Every wait in the mesh core comes from the preset
(`radio_timing` in `regional.hpp`).

## Channels

Eight logical channel slots share one physical radio preset. Slot 0 is always Public. Slots 1–7 are named/enabled or
empty/disabled; names use up to eight ASCII letters, digits, underscores or hyphens. The canonical compact
representation is exactly eight pipe-separated names beginning Public (e.g. `Public|Camp|Team|||||`). Names are local
labels; each channel's on-air identity is its channel ID (below), not its slot. Public/named describes UI
organization, not confidentiality. Messages on Public are readable by anyone. Every other channel needs an agent-side
[key](../guides/security.md#channel-encryption) (D81).

## Transmit power

Since firmware `v0.4.0` (D46), power is low, medium or high instead of a dBm number. Low is the radio's minimum, high
its maximum and medium halfway between them in dBm, rounded up. The default is high with boost off, and was medium
before `v0.13.0`.

The levels depend on the radio chip's driver, so boards with the same chip share a row. Each
[board's page](../boards/README.md) repeats its values.

| Radio chip (driver) | Boards | Low | Medium | High | Boost |
| --- | --- | ---: | ---: | ---: | --- |
| Semtech SX1262 | Heltec WiFi LoRa 32 V3, Heltec Wireless Stick V3, RAKwireless WisBlock RAK4631 | −9 dBm | +7 dBm | +22 dBm | Not available |
| Semtech SX1262 with a front-end amplifier (D67) | Heltec WiFi LoRa 32 V4 | −9 dBm | +5 dBm | +18 dBm | Not available |
| Semtech SX1276, PA_BOOST | LILYGO T-Beam V1.2 | +2 dBm | +10 dBm | +17 dBm | About 3 dB more at each level: +5, +13 and +20 dBm |
| Semtech LR1110, high-power PA | Seeed SenseCAP T1000-E | −9 dBm | +7 dBm | +22 dBm | Not available |

Values are nominal settings at the radio output, before antenna gain; they have not been measured on these units. On
the Heltec V4 they are at the SX1262, before its front-end amplifier. The build caps the chip at +18 dBm
(`REAPER_SX1262_MAX_DBM`), which by Heltec's measurements is about +28.7 dBm at the antenna port (D67). Medium is
halfway in dBm, not half the milliwatts.

Boost is the SX1276's high-power mode. It raises the PA DAC (RegPaDac 0x87 instead of 0x84) and the current limit (140
mA instead of 100 mA), and leaves the output setting alone. The datasheet limits this mode to a 1% duty cycle, which
the [airtime budget](#regional-bring-up-target) holds to while Boost is on, and adds supply and antenna-mismatch
conditions. It stays off until someone turns it on. The SX1262 and LR1110 drivers have no equivalent, so those boards
report no boost and refuse it.

Over USB, `txLevel` is 0 (low), 1 (medium) or 2 (high). It takes the place of `txPower` at the same tag. `txBoost` is
0 or 1 and is required with the other radio fields. Welcome feature bit 11 (2048) means the board uses levels, and bit
12 (4096) means it has boost. The device refuses a level above 2, and boost without bit 12. Agents do not change radio
settings on firmware without bit 11, because its `txLevel` field still holds dBm. The device screen's debug page shows
the resulting dBm.

## Channel IDs

Since firmware `v0.3.0` (D45), each channel has a 32-bit ID that travels in the radio header, so a node can hold a
channel in any free slot and still share it. Public is always ID 0 in slot 0. A named slot has a unique ID other than
0 and `ffffffff`; an empty slot has 0. IDs 1–255 are reserved: 1–7 are the channels converted from settings stored
before IDs existed (slot *k* became ID *k*, so upgraded boards keep their channels), and new channels get random IDs
of 256 or more. Two groups that create channels with the same name still get different IDs.

Over USB, `channelIds` (welcome `channelIdVersion` 1 with feature bit 10, value 1024) is eight 8-digit lowercase hex
IDs joined by `|`, in slot order, for example
`00000000|00000001|9c41e2a7|00000000|00000000|00000000|00000000|00000000`. It is required with the other radio fields.
The device rejects a table that breaks the rules above, and only admits messages, relays and receives packets on
channels in its table. Agents read firmware without channel IDs as slot *k* = ID *k* and do not change its channels or
radio settings.

The web agent shares a channel with an `RMCH1` invite: the prefix `RMCH1.` and base64url JSON with `format` `"RMCH1"`,
`id` (8 hex digits), `name`, and for an encrypted channel `key` (an `RMKEY1` bundle). Unknown fields are ignored so
later versions can add some. Joining puts the channel in a free slot with the same ID. Removing a channel is an
ordinary radio change that empties its slot; Public cannot be removed.

Radio/channel policy changes share the device's atomic revision/receipt rules. After commit and before any subsequent
radio work, active message records are failed with radio-config-changed; channel admission is updated. An old-policy
send must never leak into the new policy. Label-only edits do not cancel queued work. Accepted message status survives
temporary config resync; polling pauses until the new authoritative snapshot is ready, while incomplete uploads become
uncertain.

## Repeater mode

With `repeater` on and region US, a device works by fixed settings (D90), whatever is stored: Mesh, relaying on, High
power without Boost, no beacons, answers to discovery, no shared position, no other networks, and no waking the screen
for messages. Its label, region, preset, channels, screen timeout and LED stay its owner's. `effective()` in
`configuration.cpp` is the only place this is decided. Agents write the stored values, and show the fixed ones with
`workingRadio()`. Saving any other region turns the mode off.

It takes no messages in, confirms none and accepts none from an agent (`radioStatus` says `repeater`). It answers
discovery and link tests with no agent attached, and its presence reply says that it is a repeater (D92). The guide is [Set up a repeater](../guides/repeater.md).

**Recovery.** On every device, a radio chip that stops working is set up again every 30 seconds. A repeater whose chip
hasn't worked for 10 minutes restarts the board, unless an agent is attached. The ESP32 boards also restart when the main
loop stops for 30 seconds, as the nRF52 boards already did.

The T-Beam's driver also checks once a second that the SX1276 still has its frequency, modem settings and receive mode,
and sets it up again at once if not. A chip that restarted by itself still answers, so nothing else would show it. Like
the SX1262 driver, it also resets the chip after each minute in which it heard nothing. That reset waits for
a frame that is arriving and for the answer to one it sent, and keeps the airtime already used. The screen's
[Debug page](device-display.md) counts both kinds of failure.

## Persistent record migration

Record 11 (`v0.18.0`) stores the repeater switch; see [persistence](persistence.md#repeater-record-11).

Record 10 (`v0.14.0`) stores the switch for [Public with other
networks](radio-protocol.md#public-with-other-networks); see [persistence](persistence.md#other-networks-record-10).

Record 9 (`v0.13.0`) moves every board to Long range once; see [persistence](persistence.md#radio-preset-record-9).
Record 7 (`v0.4.0`) stores the level and boost in the existing power byte; see
[persistence](persistence.md#transmit-power-levels-record-7). Record 6 (`v0.3.0`) keeps the record 5 layout and adds
the eight slot channel IDs (32 bytes, little-endian) before the CRC; see
[persistence](persistence.md#channel-ids-record-6).

The backend still stores one atomic NVS blob. Default radio settings keep the original RC/version-1 record format
unchanged. Nondefault settings write RC/version-2: preserve the original prefix through label, then append mode (u8),
power (u8), relay (u8), channel-string length (u8), channel bytes, profile ID (u8), then the same CRC32. Maximum size
is 151 bytes. Version 1 loads with radio off/default channels. Version 2 validates every added field, complete length,
region and CRC. No migration erases storage or resets revision. Downgrading to firmware that only reads record 1 may
fail closed on record 2; ROM reinstall does not imply backward config migration.

## Regional bring-up target

Both [presets](#presets) target 915 MHz center, nominal 500 kHz bandwidth, CR4/5, 24 preamble symbols on Long range
and eight on Fast, explicit header and CRC, and output up to the board's maximum in the [power
table](#transmit-power), at most +22 dBm, or about +28.7 dBm on the Heltec V4 (D67). LoRa sync word is 0x52; Reaper
packet magic/version further identify the protocol. A project token bucket charges every original, retry, forwarded
and ACK packet, replenishes at 10%, and permits a 20-second burst. With Boost on it replenishes at 1% with a
one-second burst, the amplifier's datasheet limit. On Long range that is about one short frame every 30 seconds, so
long messages do not finish. Before it sends, a radio also listens for LoRa activity on the channel and waits while
there is some, for a bounded time. This courtesy bound is not a regulatory compliance determination, and neither are
the power levels. The pinned Semtech driver independently agrees with the airtime calculator after rounding to
milliseconds.

Primary sources checked November 1, 2026: [47 CFR 15.247](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-A/part-15/subpart-C/section-15.247) sets bandwidth/power/PSD and other requirements for applicable digital modulation systems; nominal modem settings do not establish measured compliance. [Semtech SX1262](https://www.semtech.com/products/wireless-rf/lora-connect/sx1262) supplies the hardware/driver reference. Actual band/antenna and board emission qualification remain separate; do not claim certification or apply US settings in the EU. The home-built-device provisions in [15.23](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-A/part-15/subpart-A/section-15.23) have conditions and are not a general exemption for distributing modified development boards.
