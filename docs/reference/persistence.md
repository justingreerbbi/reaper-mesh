# Device configuration authority and storage boundary

`firmware/components/reaper_device/` is the portable C++ configuration authority. It is compiled and fault-tested on
the host and runs on every board: through ESP-IDF NVS on the ESP32 boards and Zephyr NVS on the T1000-E. Power-cut
behavior on hardware is not yet tested; see [Status](../overview/status.md).

## Serialized command behavior

The board application must own one serialized authority context, validate connection/link/owner identity, decode
framed messages through the shared codec, and call `decode_command` before `apply`. The authority revalidates directly
constructed commands too. Storage callbacks are synchronous and must not reenter mutating authority methods. Read-only
test observations verify publication ordering; board access still belongs to the serialized context.

The authority checks boot identity, expected revision, exact retained requests, and per-owner sequence high-water
marks. It retains 32 recent results and eight non-evicting owner marks. Evicted requests remain unknown and cannot
execute again. Owners and receipts remain volatile; a real boot must create a fresh collision-resistant boot ID before
constructing the authority. Never reconstruct/reset this authority under the same boot identity to reclaim marks.
Transport reconnect alone must reuse it.

Successful mutations write a complete next configuration record before publishing the new in-memory snapshot or
returning committed. A definite failure retains the original state and a rejected receipt. Failed requests still
consume their sequence; repeating the same ID cannot write again. New request IDs may retry a deliberately revised
operation against a synchronized revision.

The initial missing record yields revision 0, an empty label, and an unset region. Loading an unreadable, corrupt,
unsupported-version, or invalid record does not substitute defaults or erase storage: the authority remains unhealthy.
Revision wraparound is refused.

## Storage outcomes

| Outcome | Required backend guarantee | Authority behavior |
| --- | --- | --- |
| Committed | The entire new record was accepted durably/atomically | Publish new snapshot/revision and retain committed receipt |
| NotCommitted | The old record is unchanged | Keep original state; retain rejected receipt |
| Indeterminate | The record might have changed, or durability cannot be established | Retain unknown outcome; block mutations and snapshots |

An uncertain write never becomes a success just because a read might show matching bytes. The application must
return/retain an unknown result when possible, end the logical connection, and expose a storage-recovery condition. It
must not serve a possibly stale snapshot, keep advertising writable readiness, auto-reboot, or auto-format NVS. A
later actual boot with a fresh identity loads whichever valid complete record survived; the old command outcome
remains unknown because its receipt did not survive. Tests cover both old-record and new-record survival, not actual
flash power cuts.

The backend must implement atomic replacement of one record and accurately classify failures. An NVS adapter must use
indeterminate for any error that cannot prove no change.

## Stored record v1

The internal record format is independent of USB/radio protocol versions. It contains magic `RC`, one-byte schema
version 1, little-endian u32 config revision, region byte (0 unset / 1 US / 2 EU), one-byte UTF-8 label length, label
bytes, and a little-endian CRC-32/ISO-HDLC over all preceding bytes. Total size is 13–77 bytes. Unknown versions,
invalid lengths/text/region, corruption, and truncation are rejected before publishing state. CRC detects corruption;
it is not authentication or encryption. A future migration must explicitly support prior storage schemas and downgrade
behavior.

## Evidence

Compiler-backed scenarios test commit ordering, lost-response duplicates, revision conflict, definite failure,
uncertain old/new survival, reboot identity, receipt eviction, owner exhaustion, corruption/read failure, record
bounds/revision exhaustion, malformed commands, and the framed-message-to-authority boundary. The full host check uses
UBSan locally; Linux CI is configured for ASan too. Storage is a fault-injecting in-memory fake. No test here
establishes NVS durability or ESP32 task-stack budgets.

## ESP-IDF backend

The device settings path initializes only reaper_nvs, opens namespace reaper, and commits a single configuration blob.
Missing keys yield initial state; initialization, size, read, and record failures fail closed. Set/commit errors are
indeterminate. There is no erase/reformat fallback. The separate `nvs` partition holds only [Bluetooth](bluetooth.md)
keys, address and calibration, and may be reset. Fake NVS API tests cover missing, read, set, commit, and
initialization failures; they do not qualify real flash crash safety.

## Radio settings record extension

Record 2 is now supported alongside record 1, with a maximum 151-byte blob. Existing/default radio configuration
retains record 1; nondefault policy writes record 2 on an explicit revision-checked commit. The fields and fail-closed
migration/downgrade behavior are specified in radio-configuration.md. Missing radio fields in old USB commands
preserve current policy rather than replacing it with defaults.

## Fixed-position record4

Record4 keeps the complete record3 layout and inserts10 bytes immediately before CRC32: share0/1 byte,
source0(none)/1(fixed) byte, latitudeLE32, longitudeLE32. Coordinates use degree*10^7 offsets+90/+180 (see
[Protocol](protocol.md#fixed-position-v1-phase-22a)), including a valid geographic0,0. Agents write source 0 and 0,0
when position is turned off, so the last place doesn't stay on a radio that may be lost (D83). Maximum record166
bytes. Default position policy continues writing the applicable earlier format; nondefault saved
coordinates/source/sharing require4. Unsupported older readers fail closed without erasing. All fields commit with
label/region/radio/discovery under the existing CAS and durable-publication boundary. Legacy mutations omitting all
position fields preserve them. Failed commits preserve prior policy; indeterminate commits block authority/snapshots
and require reboot reconciliation. Power-cut atomicity at every commit phase is not yet qualified.

## Screen settings record 5

Record 5 keeps the complete record 4 layout and adds 5 bytes before the CRC: the screen timeout
(little-endian u32 seconds, 0 or 10–3600) and the wake flag (0 or 1). The maximum record is 171
bytes. Readers accept records 1–5. Default screen settings (30 s, wake off) keep writing the
earlier applicable format, so a board that never changes them keeps its current record.
An invalid timeout or wake flag fails closed without erasing. Firmware that reads only records
1–4 fails closed on a record 5 after a downgrade; it never erases it. Screen settings commit
under the same revision check and durable-publication boundary as other settings, and writes
that omit them preserve them.

## Channel IDs record 6

Record 6 (`v0.3.0`, D45) keeps the complete record 5 layout and adds the eight slot channel IDs
(little-endian u32 each, 32 bytes) before the CRC. The maximum record is 203 bytes. Readers accept
records 1–6. Records 1–5 have no IDs: on load, a named slot *k* gets ID *k*, which is also what a
board upgraded from earlier firmware keeps using on air. Settings whose IDs equal that rule keep
writing the earlier applicable format; a channel with any other ID needs record 6. A table that
breaks the [channel ID rules](radio-configuration.md#channel-ids) fails closed without erasing.
Firmware that reads only records 1–5 fails closed on a record 6 after a downgrade.

## Transmit power levels record 7

Record 7 (`v0.4.0`, D46) has the same layout and size as record 6, and changes the meaning of the
radio power byte: bits 0–6 are the level (0 low, 1 medium, 2 high) and bit 7 is boost. In records
1–6 that byte holds dBm, which is checked and then ignored: those records load as medium with boost
off, so a board upgraded from earlier firmware moves to medium. Medium without boost keeps writing
the earlier applicable format; any other choice writes record 7. Readers accept records 1–7, and a
level above 2 fails closed without erasing. Firmware that reads only records 1–6 fails closed on a
record 7 after a downgrade.

## Status LED record 8

Record 8 (`v0.11.0`, D53) keeps the complete record 7 layout and adds one byte before the CRC: 1 for
LED on, 0 for off. The maximum record is 204 bytes. Readers accept records 1–8, and any other value
fails closed without erasing. Since `v0.11.1` earlier records load as off, and an LED left off keeps
writing the earlier applicable format, so a board that never turns it on keeps its current record.
Firmware that reads only records 1–7 fails closed on a record 8 after a downgrade, so turn the LED
off before installing earlier firmware.

## Radio preset record 9

Record 9 (`v0.13.0`, D66) has the record 8 layout, with a profile byte that is meant: 1 for Fast, 2 for
Long range. It is always written in full, so it is 71 bytes plus the label and channel names, at most
204. Readers accept records 1–9.

Earlier records hold only profile 1, because there was one preset. They load as Long range, and every
other setting is kept, including power and Boost. The change is stored with the next save. Firmware
that reads only records 1–8 fails closed on a record 9 after a downgrade, without erasing it.

## Other networks record 10

Record 10 (D75, `v0.14.0`) has the record 9 layout. Its LED byte now holds two switches: 1 for the LED and 2
for Public with other networks. Readers accept records 1–10. Earlier records load with the other networks off.
Firmware that reads only records 1–9 fails closed on a record 10 after a downgrade, without erasing it.

## Repeater record 11

Record 11 (D90, `v0.18.0`) has the record 10 layout, and its switch byte adds 4 for repeater mode. Readers accept records
1–11. Earlier records load with it off. The other settings are stored as they were before the switch, and `effective()`
works out the fixed ones each time, so nothing has to be restored when it is turned off. Firmware that reads only records
1–10 fails closed on a record 11 after a downgrade, without erasing it.

## Boot counter

The application keeps a 4-byte boot counter in `reaper_nvs` under the key `boot`, separate from the configuration
record, and raises it once per boot before the radio can transmit (D50). A read, write or commit failure, or a counter
at its maximum, returns zero, and the radio then transmits nothing. The counter is not part of configuration revisions
or snapshots. A board with no saved counter starts from a random value, so erasing the partition does not repeat old
message IDs. See [radio protocol](radio-protocol.md#identity-and-boot-counter).

## Updates without the button

One byte under the key `wireless` in `reaper_nvs` (ID 4 in Zephyr NVS) is 1 while updates are allowed without the button
([D91](protocol.md#firmware-updates-d91)). It is not part of the configuration record. A missing or unreadable value
means no.

## Node ID

The [node ID](radio-protocol.md#node-id) is 8 bytes under the key `node` in `reaper_nvs` (ID 3 in Zephyr NVS), and is
not part of the configuration record. A radio with none saved picks a random one at its first start, unless it already
has a configuration: then it was made before D78, and keeps its chip's number as its ID until it is reset. If it can't
read the storage, it uses a random ID for that start only, and sends nothing, because the boot counter fails too.

[Erasing a radio](protocol.md#radio-reset-d78) clears the network keys, the paired phones and this whole partition,
then restarts. Deleted flash pages are erased, not only marked. Nothing else in this document erases storage.

## Network keys

The relay chain, device key, cover key, network mode, generation, floor, proven epoch and its proof are stored in the
`reaper_keys` partition at `0x218000`, which is two 4 KiB flash sectors, not NVS, because deleted NVS entries can stay
readable in flash. The team key is never stored, and neither are [address keys](radio-protocol.md#hidden-packets).

A record is 146 bytes: magic `RK`, version 3, mode, a little-endian u32 sequence, u16 generation, floor and proven
epoch, the relay chain, device key, proof and cover key at 32 bytes each, and a CRC-32. Each
[proof](radio-protocol.md#epochs) that moves the radio forward writes a record, which is about one erase of each
sector per epoch. Hearing a frame never writes one. A version 2 record for Open mode still counts, because it holds no
keys. Any other older record reads as no network, and the next save clears it. An update erases the unused sector,
writes and reads back the new record there, then erases the old sector, so a power cut leaves one valid record. If
both survive, boot uses the higher sequence and erases the other. An invalid or blank area means no network was
chosen. A read failure leaves the radio with no network and refuses changes until a reboot reads it cleanly. The CRC
detects corruption, and flash is not encrypted until release hardening (D50).

