# Decisions and open questions

One entry per decision: what was decided, why or with what consequence, and where the detail lives. Release notes
belong in the [Changelog](../overview/changelog.md) and test evidence in pull requests. When a decision changes, mark
the old entry **Superseded** and link the new one; do not rewrite history.

Status values: **Confirmed** (owner decision), **Adopted** (implemented engineering choice),
**Proposed** (recommendation awaiting review), **Deferred**, **Superseded**.

## Open questions

Questions that need a decision now:

| # | Question | Needed before | State |
| --- | --- | --- | --- |
| Q1 | Approve, revise or reject the [product requirements](plan.md#product-requirements) as the governing baseline. They were merged from the draft project specification (version 0.3) on November 7, with its vision moved to [How Reaper Mesh works](../overview/how-it-works.md) | Treating them as authoritative over other docs | Awaiting owner approval |

## Parked questions

These cannot be answered yet. Each waits on a specific trigger; revisit it then.

| # | Question | Revisit when |
| --- | --- | --- |
| Q3 | Is 1,024 bytes the right message cap? Each fragment carries 58 bytes of overhead for 160 bytes of payload (about 27% of the frame), and a full message is 7 fragments | After the outdoor range test in the [field qualification plan](field-qualification.md), from measured airtime and delivery rates |
| Q5 | Define the application payload type for core v1: typed payloads that firmware carries, relays and acknowledges without understanding them, so features such as map items live in agents and older agents ignore unknown types (D39, D41). Includes a compact encoding for map items, replacing `RMAP1` JSON in text | Firmware carrying bytes it does not understand was built for D50 step 1. The content types and map encoding stay for the core v1 protocol review, together with Q3 |
| Q7 | GPS scope: acquisition requirements, fix freshness threshold and T-Beam wiring verification | When the owner resumes GPS work (D26) |
| Q8 | Formal performance targets (range, throughput, battery), set from the [field qualification plan](field-qualification.md) results | After field qualification, before publishing any range, throughput or battery figures |
| Q9 | EU countries and bands | When EU hardware or operation is planned (D3) |
| Q10 | Signed releases, rollback and stable-release support policy. D50 sets the direction: signed dual-slot updates, flash encryption and Secure Boot V2 on release builds. The browser installer (D54) publishes unsigned prototype firmware meanwhile | Before the first public release |

Resolved: Q2 → D6 (Apache-2.0), Q4 → D38 (keep TLV), Q6 → D40 (sandboxed code plugins), Q11 → D45 (channel IDs), Q12 →
D50 (security architecture), Q13 → D52 (rotation and rekey design), Q14 → D60 (signals add-on, removed by D65).

## Product and scope

### D1. Independent protocol
Nov 1 · **Confirmed**. Reaper Mesh uses its own documented protocol. Meshtastic is a functional
reference only: no copied code, and no interoperability beyond Public on the boards that support it
([D75](#d75-public-with-meshtastic-and-meshcore)).

### D2. One monorepo
Nov 1 · **Adopted**. Firmware, protocol schema, agent core and agents live in one repository.
See [plan](plan.md#repository-layout).

### D3. US first, EU later
Nov 1 · **Confirmed**. Develop and operate in the US. Regional profiles exist from the start, but
EU transmission stays disabled until countries, hardware and settings are verified (Q9).

### D4. Owner product phases
Nov 1 · **Confirmed**. Phase 1 working communications (complete), Phase 2 discovery and field
portal (active), Phase 3 encrypted channels, Phase 4 device presentation and power. See the
[roadmap](../overview/roadmap.md).

### D5. RACE means synchronization and recovery
Nov 1 · **Confirmed**. RACE is the discipline of designing and testing device/agent
synchronization and recovery across interrupted connections and concurrent operations. It is not
a framework.

### D6. Apache License 2.0
Nov 3 · **Confirmed** (deferred since Nov 1). First-party code is licensed under Apache-2.0,
for its explicit patent grant, contribution terms and compatibility with ESP-IDF (Apache-2.0),
the Semtech driver (Clear BSD), Leaflet (BSD-2-Clause) and libsodium (ISC). Contributions are
accepted under the same license. Meshtastic remains a functional reference only; its code is not
copied. See [`LICENSE`](../../LICENSE) and [`NOTICE`](../../NOTICE).

### D7. Agent terminology
Nov 2 · **Confirmed**. Software connected to a node is an **agent** (`agents/`,
`packages/agent-core/`). Frozen wire fixtures and storage keys keep their historical names.

### D8. Firmware image naming
Nov 2 · **Confirmed**. On the next firmware change, images are named
`{device}-reaper-mesh-v{semver}` (for example `heltec-reaper-mesh-v8.0.2`) in firmware
identification, manifests, packages and docs. Installed images are not reflashed only to rename.
Applied November 3 starting at `v0.1.0` (`tbeam-reaper-mesh-v0.1.0`, `heltec-reaper-mesh-v0.1.0`);
0.x marks pre-release builds until core v1 (D42). Firmware IDs use the protocol's `version`
field kind, which allows `.`.

### D41. Stable core, extensible edges
Nov 3 · **Confirmed**. Reaper Mesh is built for organizations that need stability. The core
(firmware and the radio and USB protocols) stays small: messaging with acknowledgments, relay,
discovery, positions, channels and a way to carry application data it does not understand. New
features go in agents and plugins, so boards rarely need firmware updates and agents keep
working with installed firmware. This contrasts with mass-market mesh projects that keep adding
requested features to the firmware core, forcing frequent firmware and app updates. A firmware
or protocol change needs a stated reason why an agent or plugin cannot do it. Optional
board-local features (screen, battery display) must not change the radio protocol. See
[design principles](../overview/how-it-works.md#design-principles).

### D42. No compatibility promise before core v1
Nov 3 · **Confirmed**. The project is in active development, used only by its maintainer and not
deployed. Until core v1, the owner may approve breaking changes to the protocols or storage
formats when they simplify the core, instead of keeping compatibility layers for earlier
prototype builds; boards are reflashed as needed. Fixtures still pin current behavior and are
only changed deliberately, with owner approval. At core v1 the formats are frozen, fixtures are
reset to that baseline, and full compatibility rules apply.

## Hardware and firmware

### D9. Boards
Nov 1 · **Confirmed**. US/915 MHz Heltec WiFi LoRa 32 V3 (first board), then a US/915 T-Beam
V1.2. Antennas are owner-confirmed. See [hardware](../guides/hardware.md).

### D10. Firmware stack
Nov 1 · **Adopted**. ESP-IDF v5.5.4 (pinned commit in `firmware/esp-idf.lock.json`) with C++17.
One serialized UART session; one NVS blob in its own namespace; storage faults fail closed with
no automatic erase.

### D11. No factory firmware backup
Nov 1 · **Confirmed**. The owner waived preserving the previous firmware and settings. This does
not authorize whole-chip or NVS erases.

### D12. No irreversible eFuse changes in development
Nov 1 · **Confirmed**. Secure boot and anti-rollback need separate design decisions (Q10).

### D13. Radio drivers
Nov 1 · **Adopted**. Vendored Semtech `sx126x_driver` 2.5.0 core (Clear BSD notices retained) for
the SX1262, and a first-party bounded SX1276 driver that verifies chip version and configuration
readback. One airtime budget covers source, relay and ACK traffic. SPI uses DMA; the non-DMA path
is limited to 64 bytes.

### D14. T-Beam target
Nov 1 · **Adopted**. A separate ESP32/4 MB target (bootloader at `0x1000`) reusing the shared
protocol and state machines. Only verified AXP2101 radio-rail bits are changed, plus the
power-key short-press interrupt bits used by the screen (D44). Battery and USB power state are
read from the AXP2101 without writing (D44). The ESP32 ROM
lacks `get_security_info`, so security eFuses are read (never written) before flashing.

### D15. OLED status display
Nov 1 · **Adopted**; the status rows were replaced by the screen pages in D44. A first-party, bounded I2C driver and
font (no third-party display library), outside protocol state. Display failures disable the display without blocking
USB.

### D16. Firmware installation
Nov 1 · **Adopted**; [D50](#d50-trusted-device-security-model) keeps this for development and makes
signed dual-slot updates the field route. A manifest-validating ROM serial updater that checks provenance, target,
layout, hashes and ROM security state, stages immutable images and preserves NVS. A single
factory app with no rollback is the prototype recovery route. Signed releases and rollback are
open (Q10). See [flashing firmware](../guides/flashing-firmware.md). Since `v0.8.0` the partition
table has two application slots and the application runs from the first; nothing writes the second
slot yet, so there is still no rollback. The browser installer (D54) writes the same four images
with the same checks.

### D44. Device screen and buttons
Nov 3 · **Confirmed**. Phase 4 step 1, owner-directed while waiting for a third board. Every
board has one main button that reaches every screen function: single press toggles the screen,
double press goes to the next page, long press returns to the main page. Extra buttons only add
shortcuts; the T-Beam PWR short press goes to the next page through the AXP2101 power-key
interrupt (enable INTEN2 `0x41` bit 3, poll and clear INTSTS2 `0x49` bit 3), the only power-chip
change beyond the radio rail. The screen shows a startup icon and title, then a main page
(device name, radio RX/TX/OFF/FAULT, new-message count, nodes heard, small version), a nodes
page and a debug page. There is no message page and no message text on the device. The screen
turns off after 30 seconds by default.

Nov 3 update (steps 3 and 5): the screen timeout and wake-on-message are device settings, set
from the portal's General page; there is no settings page on the device. They are stored in the
device configuration (record 5, `screenVersion` 1) because the device must apply them with no
agent connected, which an agent or plugin cannot do (D41). The top-right corner of the main page
shows the battery percent and a bolt when plugged in, or the bolt and `USB` with no battery
(owner direction: plugged-in state must show even without a battery), only when measured: the
T-Beam reads its AXP2101 without writing; the Heltec shows nothing until its battery input is
verified. Since `v0.6.1` the Heltec shows a measured battery-rail voltage and icon.
These features never change the radio protocol (D41). See
[device screen and buttons](../reference/device-display.md).

### D53. Status LED with an on/off setting
Nov 7 · **Confirmed**. Owner direction, Phase 4. One LED gives a short pulse on radio activity and a
slow blink while messages wait, cleared by a button press or an attached agent. The owner chose an
on/off setting in the portal, on by default, because a lit LED can give away a radio's position and
uses battery. It is a device setting because the LED must follow it with no agent connected, which an
agent or plugin cannot do (D41). This is an owner-approved exception to the pause on portal features
(D37), and it changes no radio frame. `ledEnabled` is additive and storage adds record 8. See
[device screen and buttons](../reference/device-display.md#status-led).

Nov 7 update (`v0.11.1`): at the owner's direction the LED is off by default, including its startup
flash, and is turned on from the portal.

### D55. Heltec Wireless Stick V3 target
Nov 8 · **Confirmed**. Owner direction. The Wireless Stick V3 is a supported board with its own target,
`heltec-stick-v3`, and firmware name `heltec-stick-reaper-mesh-v{semver}` (D8). It has the WiFi LoRa 32 V3's
ESP32-S3FN8, flash, partition layout and SX1262 wiring, so the build reuses the V3's board files and SDK defaults;
only the board profile and its 0.49-inch 64 x 32 screen differ. No protocol, storage or radio change (D41). The owner
confirmed the development unit's US/915 MHz model and antenna on Nov 8, which opens its radio gate. A board must not
be installed as another board's image for real use: it would report the wrong identity. A Heltec CubeCell HTCC-AB01
(ASR6501, 16 KB RAM) was checked the same day and cannot run Reaper: the firmware needs about 109 KB of RAM. See
[Hardware](../boards/heltec-stick-v3.md).

### D56. Desk relay test build
Nov 8 · **Confirmed**. Owner direction. Three boards on one desk all hear each other, so a relay is
never needed. `REAPER_RELAY_TEST=1 bash tools/build-firmware.sh BOARD` builds a test-only image into
`build/BOARD-relay-test/`, named `{device}-reaper-mesh-v{semver}-relay-test`. Before the mesh sees
a frame, that image drops any frame whose remaining hops still equal its hop limit, that is, any
frame heard straight from its sender. Two end boards running it can then only hear each other
through a relay running normal firmware. Normal builds compile none of this; it changes no wire
format, storage or protocol (D41). Pages and the installer never publish it, and the name makes
it obvious on a board. `tools/hardware-relay-smoke.ts` refuses to run unless the ends run it and the
relay does not. It tests the relay logic over real radios, not range. See
[Field qualification](field-qualification.md#1-three-node-relay).

### D57. Seeed SenseCAP T1000-E target on Zephyr
Nov 17 · **Confirmed**. Owner direction. The T1000-E (nRF52840 with a Semtech LR1110) is a target,
`t1000-e`, with firmware name `t1000e-reaper-mesh-v{semver}` (D8). ESP-IDF cannot build for the
nRF52840, so the owner chose **Zephyr** over the Arduino nRF52 core: it is pinned the same way
(`firmware/zephyr.lock.json`, Zephyr v4.5.0 and SDK 1.0.1, installed under `.tools/` by
`tools/bootstrap-zephyr.sh`), Apache-2.0, and brings a Bluetooth host with passkey bonding, USB, flash
storage and PSA Crypto. The portable components and `app/mesh_service.cpp` are shared unchanged;
`firmware/t1000-e/src/` holds the T1000-E's USB, storage, radio bus, button, LED, battery and
Bluetooth adapters, and `components/reaper_crypto/crypto_psa.cpp` computes the same frame crypto
through PSA. The LR1110 uses Semtech's LR11xx driver, pinned and vendored like the SX126x driver, with
the same modem, sync word and power levels as the SX1262 (-9 to +22 dBm on the high-power PA, no
boost). Chip firmware older than 0x0303 cannot set the sync word, so the radio refuses it. No
protocol, storage format or radio change (D41).

The board keeps its factory Adafruit nRF52 bootloader and SoftDevice S140 v7. The browser installer
installs it like the other boards, through the bootloader's serial DFU (`agents/flasher/nrf-dfu.ts`,
the protocol adafruit-nrfutil speaks): opening the USB port at 1200 baud and closing it restarts
into that mode, from Reaper or other firmware alike. Serial DFU erases only the pages an image
needs, so Reaper's settings, key and Bluetooth areas sit at the end of what it can write
(`0xe2000`–`0xea000`; the bootloader keeps the 40 KB above for app data). An update sends the
application alone and keeps them; a first install over other firmware sends it padded with `0xff`
to `0xea000`, which blanks them, because Reaper never erases storage it cannot read. UF2 files are
also built for the bootloader drive. The board has no screen, so the portal over USB shows the Bluetooth passkey.
The LR1110's TCXO supply is set to 1.6 V: Seeed's reference code says 3.0 V and firmware in wide use
says 1.6 V, and the lower value cannot overstress the part. A wrong value shows as an
`HF_XOSC_START` probe fault, not a transmission. The owner confirmed the development unit is the
US/915 MHz model with its built-in antenna (Nov 17), which opens its radio gate. GNSS, the
accelerometer, sensors and buzzer stay off. See [Hardware](../boards/t1000-e.md).

### D58. Desktop app with Tauri, and tag-driven releases
Nov 17 · **Confirmed**. Owner direction: a downloadable desktop app for macOS, Windows and Ubuntu,
developed once with the web portal, and releases built and published when the owner pushes a version
tag. The mobile app is React Native and stays in its own repository (D48); React Native's desktop
ports have no Linux, and the owner did not want Electron, so the app uses **Tauri 2** (Rust): it
shows the portal and installer builds in the system web view and adds the USB serial access those
web views lack, through a Rust bridge (`serialport`) behind an injected Web Serial shim. The portal,
`packages/agent-core` and the installer are unchanged, apart from the portal's wording when
Bluetooth is unavailable. The app is about 5 MB. Bluetooth is not in the first version: system web
views have no Web Bluetooth, and Linux passkey pairing needs a BlueZ agent, so it is later work.
Releases (`.github/workflows/release.yml`) build the firmware, site and desktop app from one tag and
publish installers, firmware zips and checksums to GitHub Releases under version-free names, which
the website's download page links to. Releases are not code-signed yet. No firmware, protocol or
storage change (D41). See [Desktop app](../guides/desktop-app.md) and [Releases](releases.md).

### D60. Signals add-on with the XIAO ESP32-C5
Nov 23 · **Superseded** by D65, which removed it. Confirmed by the owner at the time (closes Q14). Owner request: a
Seeed Studio XIAO ESP32-C5 that listens to Wi-Fi (2.4 and 5 GHz), Bluetooth LE and drone Remote ID broadcasts and
reports to the apps, either plugged into a computer's USB port or wired to a Heltec V3, which detects it and passes
its reports through the node's USB or Bluetooth link. The add-on only listens, parses broadcast metadata and never
Wi-Fi data, and keeps probe capture off by default. It speaks its own sensor protocol (`RS` envelope,
`sensor-schema.json`), which the node forwards unread. The node change is a generic accessory port: detection on a
spare UART (GPIO47 and GPIO48), a bounded frame ring, and query-based USB messages. No agent or plugin can read a UART
on the board, so this needs firmware (D41); it adds messages, a feature bit and two field kinds, and changes no
existing fixture, storage or radio format. The owner approved the accessory port as a node firmware and USB protocol
change, and the portal's Signals view as an exception to the pause on portal features (D37), like D49. The design's
own open questions (battery power, image name, an off setting, other boards) stay open until the phase that needs
them.

### D61. Signals intelligence in the agent
Nov 23 · **Superseded** by D65, which removed it. Approved by the owner at the time. The Signals tab becomes a tool
for tracking and identifying nearby transmitters:

- a radar around the user, with a detail panel;
- a local history of every signal, with notes, tags and watch flags (kept until deleted, bounded per
  record and capped in total);
- identification from a reference pack published with the portal, plus per-signal WiGLE lookups
  with the user's key, behind a setting that is off by default;
- telemetry decoded in the agent: Remote ID now, and Bluetooth sensors once `bleDevice` gains an
  optional raw `advert` field, which is approved as an appended sensor protocol field.

Direction comes only from reported positions, the user's own movement, or a compass sweep. A single
antenna measures no bearing, and the radar shows which kind each point is. Nothing is sent over the
mesh. This satisfies AI.md's scope rule for telemetry and internet use. The owner also chose
(November 23) to drop the portal's scan plan: the portal has the add-on listen to everything,
including devices searching for networks, and the filters decide what is shown.

### D62. RAKwireless WisBlock RAK4631 target on Zephyr
Dec 10 · **Confirmed**. Owner direction. The WisBlock RAK4631 core (a RAK4630 module: nRF52840 with a
Semtech SX1262) is a target, `rak4631`, with firmware name `rak4631-reaper-mesh-v{semver}` (D8); the
owner chose the core's name over the module's, as its USB name, Zephyr and other firmware use it. Like
the Wireless Stick with the Heltec V3 (D55), it reuses another board's files: the T1000-E's Zephyr
adapters and configuration (D57) unchanged, and the existing SX1262 driver unchanged (TCXO on DIO3 at
1.8 V, DIO2 as the RF switch). Its own files are a Zephyr board definition (Zephyr's `rak4631` board
assumes MCUboot and a debug probe), the SX1262's SPI bus, which also powers the RF switch from P1.05,
the LED and the radio gate. No protocol, storage format or radio change (D41).

It keeps its factory Adafruit nRF52 bootloader (RAKwireless's 0.4.3 on the owner's unit) and
SoftDevice S140 v6.1.1, so the application starts at `0x26000`, one page lower than on the T1000-E;
the data areas sit at the same addresses. The browser installer's serial DFU takes a per-board table
(`NRF_BOARDS` in `agents/flasher/nrf-dfu.ts`): each board's application start, the SoftDevice its init
packet names, and the bootloader USB IDs it accepts (`239a:0029` and `239a:002a` here), so one board's
image is never sent to another board's bootloader. The core has no user button: Bluetooth pairing
opens from the portal over USB, and the button gestures do nothing. The status LED is the WisBlock
base board's green LED1. Battery measurement waits until its divider is checked against a meter. The
owner confirmed the development unit is the US/915 MHz model with a LoRa antenna attached (Dec 10),
which opens its radio gate. Its Meshtastic flash was saved first from the bootloader drive's
`CURRENT.UF2`. See [Hardware](../boards/rak4631.md).

### D64. Heltec WiFi LoRa 32 V4 target
Dec 10 · **Adopted**. Owner direction for the target. The engineering choices below await owner
review. The WiFi LoRa 32 V4 (ESP32-S3R2, 16 MB flash, SX1262) is a target, `heltec-v4`, with
firmware name `heltec-v4-reaper-mesh-v{semver}` (D8). It keeps the V3's pins for the button, LED,
battery sense, Vext and screen, so like the Wireless Stick (D55) it reuses the V3's board files and
partition layout. No protocol, storage format, mesh or
radio-format change (D41). Three things differ from the V3, and each is selected by the
board's build alone:

- **Native USB.** The V4 has no serial bridge: its USB-C port is the ESP32-S3's USB Serial/JTAG.
  With `REAPER_USB_SERIAL_JTAG`, the shared app carries the agent link over that instead of UART0.
  The bytes and framing are the same. The installer's esptool-js already resets this port into the
  ROM bootloader by its USB IDs.
- **Front-end amplifier.** A GC1109 (to hardware 4.2) or KCT8103L (4.3) sits after the SX1262.
  Heltec's pin table and library give its supply (GPIO7), enable (GPIO2) and amplifier select (GPIO46
  on the GC1109, GPIO5 on the KCT8103L); the SX1262's DIO2 switches it between receive and transmit.
  The board's radio bus powers it with the radio and drives both select pins high, as Heltec's
  library leaves them. That works on either version without reading which one a unit is, and each
  select pin is a free header pin on the other version.
- **Transmit cap** (replaced by [D67](#d67-heltec-v4-output-and-sx1262-reception)). The SX1262 driver's levels run to
  the chip's +22 dBm, which would overdrive the amplifier: Heltec's own library never sets the chip above +20 dBm on a
  V4. `REAPER_SX1262_MAX_DBM` (default 22, unchanged for every other board) caps the V4's chip at +9 dBm, so low,
  medium and high are −9, 0 and +9 dBm at the chip. By Heltec's conversion tables that is about +20 to +22 dBm at the
  antenna port, inside the +22 dBm the [regional target](../reference/radio-configuration.md#regional-bring-up-target)
  allows. Using the amplifier's full 28 dBm would need an owner decision and a measurement. Output has not been
  measured.

The owner's unit (Dec 10) was identified read-only: an ESP32-S3 with 2 MB embedded PSRAM and 16 MB
flash running Heltec's `heltec_wifi_lora_32_V4` factory test. Its hardware version was not read.
The same day it was installed with the updater and answered `hello` and `sync` over native USB. On
Dec 29 the owner confirmed it is the 915 MHz model with its antenna attached, which opens its radio
gate, and decided to list the V4 as supported before the radio link and Bluetooth checks in
[Adding a board](adding-a-board.md#4-qualify-it-on-hardware). Those checks stay open.
See [Hardware](../boards/heltec-v4.md).

### D66. Long range by default, and the field test
Dec 29 · **Confirmed**. Owner request and approval, after a walk with a Heltec V4 lost a T-Beam 30 feet up
at 223 m, both on High. It is an owner-directed exception to the pause on portal features (D37), like D49.

- **Long range is the default.** The only preset was SF7, chosen for speed. SF11 at the same 500 kHz and
  frequency is received about 10 dB weaker for about nine to ten times the airtime. The bandwidth stays
  at 500 kHz because a single US channel has to be at least that wide. Fast stays as a choice, not the
  default. New boards start on High power.
- **Upgraded boards move once.** A group half on each preset would look broken, so the first `v0.13.0`
  start moves every board and keeps its other settings. Boards on different presets cannot hear each
  other, which the portal says before a change is saved.
- **Airtime is 10% with a 20-second burst**, up from 1%. The old limit was a project choice, not a rule
  for this band, and a full message would not fit it on Long range. Boost keeps 1%, its datasheet
  limit. Radios now listen before they send.
- **Receivers.** The T-Beam's driver cleared a bit that Semtech's errata needs set at 500 kHz. The V4's
  held its amplifier module in transmit while receiving. The SX1262 and LR1110 now use their more
  sensitive receive setting. Which of these caused the 223 m limit is not proven until the walk is
  repeated.
- **Link tests are in the firmware** because an app cannot do this (D41): the far board has to answer
  with nobody there, and only the radio knows how well it heard a frame. The firmware sends one test and
  answers one. Repeating them, the map and the CSV are in the apps. A board that answers can be found by
  anyone with its network's keys, which in Open mode is anyone.

Details: [presets](../reference/radio-configuration.md#presets), [link tests](../reference/radio-protocol.md#link-tests),
[persistence](../reference/persistence.md#radio-preset-record-9).

### D67. Heltec V4 output and SX1262 reception
Dec 29 · **Confirmed**; the owner approved the V4's higher output. The owner reported that Meshtastic
reaches hundreds of meters farther on the same V4 and T-Beam, so each radio setting and pin was
compared with Meshtastic's and RadioLib's current source and with Heltec's 4.3 schematic. No code was
copied.

- **V4 output.** D64's cap was based on a wrong assumption. The schematic has a pad of about 21 dB between
  the SX1262 and the amplifier (17 dB on 4.2), so +22 dBm at the chip does not overdrive it. Heltec's
  measurements of 4.3.1 at 915 MHz give +22.3 dBm at the antenna port at the old setting of +9, +28.7 at +18
  and +29.0 at +22. Meshtastic uses +22. `REAPER_SX1262_MAX_DBM` becomes 18, which gains about 6.5 dB
  and leaves out the last steps, which add heat and almost no output. This passes the +22 dBm the
  regional target allowed; 47 CFR 15.247 allows +30 dBm for a 500 kHz digital channel with an antenna of up to 6 dBi.
- **Receive patch.** Bit 0 of the undocumented register 0x8B5 is set, as Meshtastic and MeshCore do on Semtech's advice
  through Heltec. No measurement in dB was found.
- **Settings are read back.** The SX1262 takes no register writes for a while after its image
  calibration and does not say so. The driver now waits 50 ms and reads back the settings that affect range.
  Whether any were lost before is not known.
- **Quiet receivers are reset.** Automatic gain can stick low after a strong signal. After a minute without
  a frame, the driver sets the SX1262 up again, which takes about 100 ms.
- **Not changed.** The pins that switch the V4's amplifier match the schematic. The T-Beam's
  registers match, except that Meshtastic runs it at +20 dBm without the datasheet's 1% limit; ours
  needs Boost for that. The eight-symbol preamble stays: Meshtastic's 16 is for receivers that sleep.
- **What stays different.** Meshtastic's Long Slow (SF12, 125 kHz) is about 8.5 dB more sensitive than Long range and
  takes about 12 times the airtime. LongFast (SF11, 250 kHz) is 3 dB and twice. Both are narrower than the 500 kHz
  that a single US channel needs under the digital modulation rule. SF12 at 500 kHz would give 2.5 dB for about 1.9
  times the airtime.

Sources: Heltec's [4.3
schematic](https://resource.heltec.cn/download/WiFi_LoRa_32_V4/Schematic/HTIT-WB32LAF_V4.3.pdf), [4.3.1 output
measurements](https://resource.heltec.cn/download/WiFi_LoRa_32_V4/HTIT-WB32LAF_V4.3.1_Transmi-Power-Comparison.xlsx)
and [GC1109 datasheet](https://resource.heltec.cn/download/WiFi_LoRa_32_V4/datasheet/GC1109_EN_V0.9.2.pdf). No
KCT8103L datasheet was found; its switching table comes from Meshtastic's variant file and Heltec's library.

### D65. Signals removed
Dec 29 · **Confirmed**. Owner direction. The Signals tab and its ESP32 scanner add-on (D60, D61) are
removed: Reaper Mesh is an off-grid messaging system, not a tool for finding and tracking nearby
devices. The add-on's firmware, sensor protocol, simulated add-on, reference data and WiGLE lookups
go with it, and the accessory port planned for the Heltec V3 is dropped. The USB codec returns to its
form from before D60, with the same bytes, fixtures and storage. The local wipe still deletes the
database the tab left in a browser. The code and its design documents are kept on the
`feat/signals-addon` branch.

## Protocol and synchronization

### D17. Device is authoritative for configuration
Nov 1 · **Adopted**. Compare-and-set revisions and atomic persistence; a successful write is
acknowledged only after it is stored; lost replies are resolved by query. See
[persistence](../reference/persistence.md).

### D18. USB framing and encoding
Nov 1 · **Adopted for the prototype**. COBS with a zero delimiter, a versioned header, a
2,048-byte maximum payload and CRC-32; logs on a separate path. Payloads use a schema-driven TLV
with generated TypeScript and C++ descriptors (kept, D38). See [protocol](../reference/protocol.md).

### D19. Request history and recovery
Nov 1 · **Adopted**. Bounded FIFO receipts plus non-evicting per-owner sequence marks.
Reconnect recovery only queries; evicted results stay unknown and can never re-execute. Startup
repeats the same hello at most every 500 ms within a five-second deadline.

### D20. Additive configuration compatibility
Nov 1 · **Adopted**. Config schema 1 gains optional fields and capabilities. Omitted fields
preserve newer settings so older agents can still edit. Storage records 1–4 stay readable; a
newer record is written only when needed. Policy changes quiesce queued messages first.

### D21. Radio frame and mesh
Nov 1 · **Adopted**; [D50](#d50-trusted-device-security-model) replaced the frame layout with radio version 2 (58
bytes of overhead, no CRC-32), and [D77](#d77-radio-format-that-hides-who-and-where) with version 3. An independent
radio frame with a 54-byte header and CRC, up to 160 payload bytes per fragment and 7 fragments per message. Bounded
managed flooding with duplicate suppression and hop limits. TX completion is distinct from destination ACK. See [radio
protocol](../reference/radio-protocol.md) and Q3.

### D22. Channels and relay role
Nov 1 · **Adopted**. Eight logical channel slots share one radio profile; names add no RF
capacity or privacy. Relaying is a per-node setting, separate from channel type.

### D23. Inbox
Nov 1 · **Adopted**. The inbox has its own sequence and cursors, separate from configuration
counters, and reports retention gaps. Local delivery to the connected node is explicit and makes
no RF claim. Inbox v2 (Nov 2) adds the original RF destination so broadcasts stay in channel
threads and direct messages appear in peer threads; v1 remains readable. See
[messaging and inbox](../reference/messaging.md#reading-the-inbox).

### D24. Discovery v1
Nov 1 · **Adopted**; [D50](#d50-trusted-device-security-model) will also require an attached agent for beacons and
replies, and move them under the team key. A separate control namespace, so text/ACK bytes are unchanged. Beacons,
discovery responses and location sharing are independent settings, all off by default. A presence reply acknowledges
discovery only; replies never trigger replies. Manual requests are rate-limited with jitter and at most six replies
per minute. See [discovery and position](../reference/discovery.md).

### D25. Fixed position before GPS
Nov 1 · **Adopted**. Saved coordinates as offset fixed-point integers shared by USB, storage and
radio; sharing is opt-in; the computer's location is never used. Position-bearing reports use
control payload v2; manual requests stay name-only v1 so older nodes still respond.

### D26. GPS deferred
Nov 2 · **Confirmed**. T-Beam GPS (Phase 2.2b) is deferred. Fixed positions serve the map. See Q7.

### D50. Trusted-device security model
Nov 4 · **Confirmed** by the owner, with all six recommendations accepted (closes Q12). Not yet built, so existing
behavior stands until each step ships. Four key layers: a relay key on every radio that admits and forwards team
frames without reading them; a team key that agents load into their radio's memory, protecting headers, beacons and
ACKs; channel keys on agents; and pairwise direct-message keys on agents using Noise pattern K. A radio with no agent
attached is a relay and sends nothing of its own (owner direction). Trust starts from in-person setup by a team
authority, with optional deputies and a sealed backup; losing the authority freezes membership and does not stop
communications. Keys rotate automatically with a hash ratchet, and removing a member needs an explicit rekey. Open
operation stays available with today's channel keys and the same frame format, and a radio stays silent until a mode
is chosen. A small firmware alert lets a backgrounded mobile app learn of new messages. Amends D16, D24, D33, D34, D45
and D47 as each step ships, and sets the direction for Q5 and Q10. The new radio format comes before field
qualification (D37 otherwise stands). An independent security review is still outstanding. See [Security
architecture](security-architecture.md). Direct messages are built (D73).

### D51. Team setup in the portal before field qualification
Nov 4 · **Confirmed**. Owner direction: the owner tests through the web app, so team setup cannot wait behind D37, and
test tools are not the way to use it. This is an exception to the pause on portal features, like D49. The portal's
Radio network page creates or joins a team by an `RMTEAM1` QR code, adds a radio as a member or relay, and reloads the
team key when a radio needs it. It needs no firmware change. This first version has no roster, deputies, rotation or
member removal, so anyone with the code can join, and removing someone means creating a new team. A missing PIN only
shows a warning for now, although D50 calls for requiring one in team mode. See the [web portal
guide](../guides/web-portal.md).

### D52. Rotation and rekey design
Nov 5 · **Confirmed** by the owner, with all five recommendations accepted (closes Q13). Rotation (2a) is built in
`v0.10.0`, and rekey and relay status (2b) are not. It has had no independent security review. Amends D50 for relays:
a radio holding only the relay key forwards frames within an epoch window but erases old keys only on an epoch proof,
a value from a one-way chain that agents hold and a relay key cannot produce, because a stolen relay key could
otherwise strand relays. A flagged network frame carries proofs, rekeys and relay status to radios with no team key.
Until step 4, a rekey reaches only the radios the issuing browser filled, and the portal calls it **Replace relay
key**, because it locks out a radio and not a person. The rotation half (2a) is built before the three-node relay test
so that test covers epoch changes, and rekey and status (2b) follow it, which changes the roadmap's order. Portal
controls for this work are an exception to D37, like D49 and D51. The rotation interval is limited to between 6 hours
and 7 days. See the [rotation and rekey design](rotation-design.md).

### D38. Keep the schema-driven TLV encoding
Nov 3 · **Confirmed** (closes Q4). The USB protocol keeps its schema-driven TLV encoding, with
TypeScript and C++ descriptors generated from `packages/protocol/schema.json`. It is
implemented, fuzz-tested and pinned by frozen fixtures; moving to Protocol Buffers would need a
new protocol version, new codecs on both sides and a compatibility path for current firmware.
Revisit only if outside agent developers need Protobuf tooling.

## Agent and portal

### D27. Agent stack
Nov 1 · **Adopted**. TypeScript and Vite with native DOM controls and Leaflet for the map; no UI
framework yet. Web Serial in Chromium browsers.

### D28. Browser journal
Nov 1 · **Adopted**. Identity, counters, outcomes, message bodies and inbox are saved to
`localStorage` before any mutation is sent. A Web Lock allows one writer per browser storage
bucket. Reload turns unfinished work into `unknown` and never replays uploads. Corrupt storage is
kept for export until an explicit reset. Message bodies are stored in plaintext locally.

### D29. Sent history separate from recovery budget
Nov 2 · **Adopted**. A rolling 160-entry sent history, separate from the 32-entry limit on
unresolved operations, within a 1 MiB journal.

### D30. Messaging-first portal
Nov 2 · **Confirmed**. Supersedes the earlier light, map-first design. A Signal-style dark
messaging workspace with conversations and threads, a separate map, and settings apart from daily
messaging. No invented read receipts, timestamps, positions or online state. See
[web portal](../guides/web-portal.md).

### D31. Local deletion and unread state
Nov 2 · **Adopted**. Deletion and read state are browser-only and identity-scoped, with bounded
tombstones so deleted messages do not reappear on reconnect. Unread counts are local UX, not
device read receipts. Since December 2026, full records drop those for messages the browser no
longer holds, deletions last, instead of refusing further reads and deletions.

### D32. Task-first settings
Nov 2 · **Confirmed**. Routine setup first, technical maintenance under *Advanced*, primary
actions beside their section.

### D33. Agent-side channel encryption
Nov 2 · **Adopted**; **superseded in part by [D50](#d50-trusted-device-security-model)** once built: radios will hold
a relay key and, in memory, a team key, while channel and direct keys stay off radios. XChaCha20-Poly1305 envelopes
created in the agent; devices carry ciphertext only and never see keys. Direct messages used the channel group key
until D73 gave each person their own. A channel without a key is plaintext, and one with a key is always encrypted
(D69). See [security and privacy](../guides/security.md#channel-encryption).

### D68. A channel's key is never replaced
Dec 29 · **Confirmed**. Owner direction. **Rotate key** is removed from the apps. It replaced the
key only in the app where it was pressed. Everyone else still had to scan a new code, two people
rotating at once could not read each other, and a removed member could still send with the old key.
Shutting someone out means a new channel, which has its own random ID and key. The key number (epoch)
stays in the `RME2` envelope, `RMKEY1` codes and saved keys, so formats do not change; new keys are
always number 1. Team network rotation
(D52) is separate and stays.

### D69. A channel with a key is always encrypted
Dec 29 · **Confirmed**. Owner direction. **Require encryption** and **Remove key** are removed from the apps. Turning
encryption off sent plain text that other members' apps rejected and strangers could read, and showed plain text from
anyone as if it came from a member. Having a key is what makes a channel encrypted, so nothing saved can turn that
off. Public never has one (D72). The saved list of encrypted channels stays, because a PIN-locked app needs it to know
which channels are encrypted before it can read the keys.

### D70. A scanned code can replace a wrong key
Dec 29 · **Confirmed**. Owner direction. Narrows D68. An app that made its own key for a channel its members already
encrypt could not read them, and scanning the right code did not help, because both keys were number 1. **Create a
key** is no longer offered on a private channel known to be encrypted by others. When a code's key differs from the
one held, the app asks, then sends with the code's key. That includes a code with a lower number, with a warning. The
old key is marked `replaced` in the app's saved keys. It still opens messages made with it, so saved history stays
readable, including any new ones from someone who still has that key, but it is never used to send or share. Codes and
envelopes do not change.

### D71. Ask before sending unencrypted without a key
Dec 30 · **Superseded** by [D81](#d81-every-channel-but-public-needs-a-key). From the owner-requested review of both
apps. An app with no key for a channel cannot tell an open channel from a private one whose key was erased, or that
another phone added to the board. So it asks once before the first unencrypted message, unless the person created or
joined the channel without a key. Public is exempt, because it is always open (D72). The answer is remembered apart
from the messages, so deleting them does not change it. Two rules follow the same idea. An unencrypted message hidden
by a key can still be opened, because it may be a call for help. Location sharing turned off on a board from another
app stays off.

### D72. Public is always open, channels start from Comms, and names do not change
Dec 30 · **Confirmed**. Owner direction. Three changes to channels in both apps, with no firmware or
protocol change. The firmware never knew whether Public was encrypted.

- **Public is never encrypted.** The apps cannot create, scan, import or share a key for it, and always
  send on it in the clear. A message that was encrypted is never offered again unencrypted. The rule is
  about a conversation, not a channel: direct messages also travel on channel ID 0, and have keys of
  their own (D73).
- **Channels start from Comms.** A **+** there offers **Create a channel** and **Join with a code**, using
  the existing form and scanner. A new channel opens its QR code first, because the others need it, then
  its conversation. A joined one opens its conversation.
- **A channel keeps its name.** The web portal's rename is removed, and scanning a code for a channel
  already on the board does not change its name. The name was only ever local to one board, so renaming
  left people with different names for the same channel.

### D73. Direct messages are private, with keys in the apps
Dec 30 · **Confirmed**. Owner direction: direct messages use a public and a private key and are secure from
the start, and the keys live in the apps, so a lost radio can't reveal messages. It builds the direct
message part of [D50](#d50-trusted-device-security-model) before the rest of step 4, with no firmware,
radio or USB change. It has had no independent security review.

- **One key pair for each radio**, made by the app on first connection. Every app that uses the radio needs the
  same pair, so the first setup asks about other devices, and the key can be copied by a QR code.
- **Noise K, as D50 planned.** The version, the kind and both node IDs are bound to each message. The web portal
  uses libsodium and the mobile app uses `@noble/curves` and `@noble/hashes`. Both pass the published Noise
  test vectors and read each other's messages.
- **Never open.** A message without a key waits in the app. There is no way to send it open instead, and the
  shared sending code refuses plain text to one node. Hardware test tools have a separate, named route.
- **First key trusted, changes never.** The first key seen for a radio is remembered. A different one is only a
  notice: messages keep going to the known key, and the person can accept the new one, or only scan it if the
  known key is verified. At first it stopped sending, but anyone can send a key as someone else, so one forged
  request could block a conversation again and again. The weak point is first contact: someone who answers first with
  a false key is believed until the two people compare codes.
- **Key traffic is limited**, so a stranger can't use up a radio's airtime. The limits are in
  [Private direct messages](../reference/messaging.md#private-direct-messages).
- **An open direct message is never shown**, whether or not the sender's key is known. It isn't announced either,
  and a map item in one isn't taken in. Anyone could have written it.
- **Delivered has a new meaning.** The radio's acknowledgment shows as **Reached their radio**, and **Delivered**
  means the other person's app opened the message.

Not chosen: keys on the radio, which would let one radio serve several apps without copying, but would give up
every message to whoever finds it.

### D75. Public with Meshtastic and MeshCore
Dec 30 · **Confirmed**. Owner request; amends [D1](#d1-independent-protocol). A board can use Public on the
default public channels of Meshtastic (Long Fast) and MeshCore, to send and to receive. It is a courtesy, so
it is off by default, and turning it on warns that messages can be missed.

- **Public only.** Private channels, direct messages, positions and discovery stay on Reaper Mesh. So does
  Public on a team's network.
- **Taking turns.** There is one radio. It checks each network for a moment in turn and stays when it hears a
  message starting. While it receives or sends on one network, it is deaf to the others.
- **A longer start on every Long range frame.** The preamble grew from 8 to 24 symbols on every board, so a board
  taking turns has time to notice a Reaper frame. A full frame takes 968 ms instead of 903.
- **Why firmware.** An app cannot retune a radio within milliseconds, and the board has to hear with no app
  attached (D41).
- **Heltec WiFi LoRa 32 V4 only**, on Long range. The other boards have no switch yet.
- **Not trusted.** The board gives such messages a sender of their own, `meshtastic-` or `meshcore-` and eight
  digits, and the apps show which network it was. Nobody has checked the name: anyone there can use any name.
- **No copied code.** The Meshtastic part is written from its public documentation, because its code is GPL.

Not chosen: turning it on by default, which would cost every board messages of its own. Open: passing these
messages on to boards without the switch. Not planned: joining Meshtastic to MeshCore, or repeating for MeshCore.

Details: [Public with other networks](../reference/radio-protocol.md#public-with-other-networks).

### D76. Private location sharing
Dec 30 · **Confirmed**. Owner request: someone may want to share where they are, but not openly on the mesh. An app
can send its position to chosen people and private channels, encrypted. It adds to the position in beacons, which
stays as it is for people who don't mind who sees it.

- **Inside the encryption there already is.** A position travels as a private direct message (D73) or an encrypted
  channel message. Boards carry it without knowing what it is, so no firmware changes.
- **Never open.** Only a channel with a key, or a person whose key is known, can be chosen. Public can't be (D72).
  The shared code refuses to send anything that isn't encrypted.
- **Off by default, and it ends.** The first choice is one hour. The end time travels with each update, so
  others drop the position then without being told. Stopping early tells them.
- **Rounding happens before sending.** About 100 m or 1 km, to the middle of a fixed grid square, so averaging many
  updates tells no more than one.
- **One position, not two.** Starting turns off the open one from the same radio, and the app says so if it
  is turned on again.
- **Light on the air.** At most four people or channels, an update only after moving, no more often than every
  5 minutes on Long range or 1 minute on Fast, and a repeat every 10 minutes. No receipts.

It comes from the app, so it only updates while the app is open and connected. A board with its own GPS sharing
privately would need keys on the board, which D50 rules out. Since [D79](#d79-signed-messages) a position on a channel
counts only if it is signed by the member it names. Details: [Private
locations](../reference/messaging.md#private-locations).

### D77. Radio format that hides who and where
Dec 30 · **Confirmed**. The owner asked for the findings of the security, privacy and location review to be fixed.
The details are Claude's choices. Replaces radio version 2 with version 3, with no compatibility (D42, D74): every
radio is updated together, and teams are added to them again. It amends [D50](#d50-trusted-device-security-model),
which keeps its two network keys, and has had no independent review.

In version 2 an outsider could tell teams apart and count their days by the hint and epoch. In Open mode anyone could
read who wrote to whom, on which channel. On a team every member could.

- **Nothing constant in the clear.** The hint is gone. The epoch is covered with a key that all of the team's radios
  hold, relays included, so a relay needs nothing new to do its work.
- **A second seal for private packets.** A private channel, and two people whose apps have each other's keys, get an
  address key. The kind, channel, sender, recipient and numbers of their packets are under it, and so are their
  acknowledgments, which strangers could forge before.
- **Radios recognize, and never read.** An address key is worked out one way from keys that stay in the apps. A radio
  given one can pick out a message and acknowledge it with no app attached, but can't open it. Not chosen: having the
  radio hand every hidden packet to the app, which would end acknowledgments and fill the inbox with other people's
  messages.
- **In memory only.** A lost radio that is switched off holds none. The cost is that a radio that restarted can't
  recognize private messages until an app connects. D50 accepted the same for the team key.
- **First contact stays open.** A radio without your key can't recognize you, so the first messages between two people
  name both. Not chosen: trying every known key on every message in the app, for the reason above.
- **Never open by accident.** A radio refuses a private message it can't hide, and only a direct message can ask for
  an open header.
- **Link tests follow.** Strangers get an answer only while replying to discovery is on, so a quiet radio can't be
  found by testing for it.
- **Room to grow.** A kind that a radio doesn't know is passed on if it is authentic, so a later kind can cross
  radios that haven't been updated.
- **Why firmware.** The radio writes and reads its own headers, so no app can hide them (D41).

It can't hide that a radio is sending, when, for how long or from where. Details:
[Radio protocol](../reference/radio-protocol.md#hidden-packets).

### D78. Random radio ID, with reset and erase
Dec 30 · **Confirmed** with D77. A node ID was the chip's factory number. It never changed, other firmware on the same
board uses it too, and it gave away the maker. Now a radio picks a random 64-bit ID at its first start.

- **A new one on request,** from any app that may use the radio. Settings, channels and team stay. Everyone else sees a
  new radio, so conversations and keys start over.
- **Radios already set up keep their ID** until someone asks for a new one. Changing it by itself in an update would have
  broken their owners' conversations.
- **Erase** clears everything on the radio, for giving it away. It needs the cable or the button, like changing keys.

Not chosen: changing the ID on a schedule. Contacts and direct messages go by it, so each change would lose them.

### D79. Signed messages
Dec 30 · **Confirmed**. The owner asked whether device keys can show who wrote a message. Any member of a channel could
write as another, because they share its key.

- **Every message on a private channel is signed**, and so are positions and map items on it.
- **With the key people already have.** XEdDSA signs with the X25519 key pair of D73, as Signal does. The review
  suggested a second key. One key is simpler: the one you checked by scanning proves both who a direct message is for
  and who signed. The two uses can't be confused, because each signature starts with its own label.
- **Keys come by themselves.** Apps ask for a missing key on the channel, under its encryption, so nobody outside learns
  who is on it.
- **Say it, don't block it.** A message with the wrong signature is shown with a warning, because it may be from
  someone with a new phone. A position with a wrong or missing signature never reaches the map.
- **What is inside is typed and dated.** Words can't pose as a map item, and a recorded message shows when it was
  written.
- **Cost.** 64 bytes. 40 characters on a private channel take 968 ms on Long range, by calculation, and still fit one
  frame.

The first key an app sees is trusted, as in D73. Details: [Channel messages](../reference/messaging.md#channel-messages).

### D80. Signing on Public is a choice, and off
Dec 30 · **Confirmed** with D79. The same signature works on Public. It is off by default, because a lasting key lets a
stranger link everything one person says there, whatever name and ID they use. Signed messages don't go to Meshtastic
or MeshCore (D75), which can't read them.

### D81. Every channel but Public needs a key
Dec 30 · **Adopted**. Replaces D71. A channel without a key was readable by anyone, looked private, and under D77 has no
address to hide behind. New channels always get a key, and nothing is sent on one without it. That leaves one open
place, Public, and one rule to explain.

### D82. The PIN covers places
Dec 30 · **Adopted**. With an app PIN, the web portal also encrypts the map, recorded tracks, field tests and the places
where people were heard. Before, the PIN covered keys and private messages, and left a history of where someone had
been readable in the browser. The phone app encrypts all of it already.

### D83. How exact an announced position is
Dec 30 · **Adopted**. A position in beacons can be exact or rounded to about 100 m or 1 km, like a private one (D76). The
app rounds before the radio gets it, so the radio can't give away more. New sharing starts at 1 km. A radio that
already shares an exact place stays exact, because that was its owner's choice. **Off** now erases the place from the
radio, so a lost one doesn't show where it was.

### D84. Reactions
Dec 31 · **Adopted**. Owner request, and an exception to [D37](#d37-field-qualification-before-new-portal-features).
People can answer a message with one of six emoji. The apps do all of it (D41), so no radio needs new firmware.

- **As private as the message.** A reaction to a direct message or on a private channel is sealed and signed the way the
  message was. On a channel it counts only if its signature isn't someone else's.
- **A number, not text.** Each one has the same size, also when it is taken back, so its length says nothing. Nobody can
  put words of their own on someone's message.
- **It names its message by a hash** of the encrypted bytes, or of the message's ID on Public. Both ends already have it.
- **Little airtime.** One goes out 2 seconds after it is chosen, so changing your mind is free. They go one at a time,
  after the person's own messages. One that can't go out within a minute is given up, and only the person sends it
  again.
- **Not on other networks.** One would arrive on Meshtastic and MeshCore as text without its message, so none is sent
  there and their messages can't be reacted to.
- **Cost.** A radio can't tell a reaction from a message. So one takes a place among the 8 it holds, and can wake its
  screen and light. Avoiding that needs firmware, and is left until reactions have been used on real radios.

Details: [Reactions](../reference/messaging.md#reactions).

### D85. Learned routes
Dec 31 · **Adopted**. Owner request: Reaper Mesh should learn the best route, as Meshtastic and MeshCore do. The
details are Claude's choices. Until now every radio in reach passed on every message.

- **Only private messages between two people.** Their header is hidden, so a route can't be tied to a name. Public and
  channels are for everyone, so they still go through every radio. So does a first message, whose header is open.
- **No list of radios in the message.** The other two put IDs or short hashes of radios in a frame. That would show an
  outsider who sits between two people, and D77 had just removed such marks. Here each radio knows only that it is on
  a route, by a key that changes with every route.
- **Relays stay simple.** A relay-only radio can be part of a route. It needs no new key.
- **A route may fail, a message shouldn't.** One round on the route, then all three ordinary rounds. So a wrong or old
  route costs time and never a chance to arrive.
- **The fastest way, without weak links.** The first copy wins, because it comes from the shortest and least busy way.
  A signal close to the limit is left out, since it would work once and then fail.
- **Short-lived and in memory only.** 15 minutes, because people move. A lost radio shows nothing about old routes.
- **Why firmware.** A relay has to decide within milliseconds, often with no app attached (D41).
- **Breaking,** as the owner allows before core v1 (D42, D74): `v0.14.0` drops these frames.

What it costs: in Open mode a stranger nearby can tell for up to 15 minutes that some messages belong together, though
not whose they are. Not chosen: hiding that too, with a public-key operation in every relay, which is slow on these
boards and makes each answer longer. Also not chosen: no routes in Open mode, which is where most radios are.

It was adopted on simulation alone, and new radio features were meant to wait for field tests
([D37](#d37-field-qualification-before-new-portal-features)). Details: [Learned
routes](../reference/radio-protocol.md#learned-routes).

### D86. Seeing the route
Dec 31 · **Adopted**. Owner request: show the route a message takes, as Meshtastic's traceroute and MeshCore's path
tracing do. The details are Claude's choices.

- **The acknowledgment carries it.** A message can ask, and then each radio on the route signs the answer with 3
  bytes. There is no separate trace message, so nothing extra is sent. The answer grows by 9 bytes, only when asked.
- **Marks, not names.** The 3 bytes come from the radio's ID and a key that belongs to that one message. The app tries
  the radios it knows and sees which fit. A list of IDs or fixed short hashes would undo what D77 and D85 hide.
- **Off until someone turns it on.** In Open mode anyone who heard the answer can test a radio they already know
  against the marks. They learn that it passed on a private message, never whose. With only a few radios around, that
  could help them guess, by ruling radios out. So it is the sender's choice, explained where it is turned on.
- **Only what someone wrote.** Receipts, reactions, keys and positions never ask. Neither does a first message, whose
  header is open.
- **A hint, not proof.** Anyone with the relay key can sign as any radio they know. No decision is made from it.
- **Breaking only when used.** With it off, every frame is the same as in `v0.15.0`. A `v0.15.0` radio drops a message
  that asks.

Not chosen: showing the strength of each hop, which costs more time on air and tells a listener more. Also not chosen:
a trace without a message, which would let anyone make a network answer. Like D85, it has never run through a real
relay. Details: [Showing the route](../reference/radio-protocol.md#showing-the-route).

### D87. Offline maps
Dec 31 · **Adopted**. Owner request, and an exception to [D37](#d37-field-qualification-before-new-portal-features).
People can download a map area and use it without internet. The apps do all of it (D41), so no radio needs new
firmware.

- **Only from services that allow it.** Esri's terms don't, so its maps stay for looking at online. Streets come from
  [OpenFreeMap](https://openfreemap.org/tos/), which allows a download a person starts of up to 3,000 tiles and 50 MB,
  four requests at a time. Topo and Satellite come from the US Geological Survey, are in the public domain and only
  cover the United States. It names no limit, so they get the same one.
- **The limit is never passed quietly.** The size is worked out from a few real tiles first, and a download that turns
  out bigger stops. Splitting a large area by itself would go against the terms, so the person chooses less.
- **The same rules and words in every app.** `agents/web/offline-maps.ts` counts, limits, picks and draws, and is
  copied to the phone app like the protocol code.
- **Kept where each platform keeps large files.** IndexedDB in a browser, MapLibre's own store on a phone. Not
  encrypted: tiles are public, but which ones are there shows where someone plans to go. Erasing local data deletes
  them.
- **A street style of our own.** No icons and one bundled font, so nothing else has to be downloaded. In a browser
  MapLibre GL draws it, and is loaded only then. Leaflet stays, because replacing it would touch every map tool.
- **The web app opens offline** with a small service worker that keeps only its own files. It never touches the
  installer or firmware, where an old copy could do harm.

Not chosen: our own tile server, which costs money and would see where people go. Also not chosen: one map file for
each region, which is far more than most people need, and needs hosting.

### D88. Getting started walkthrough
Dec 31 · **Adopted**. Owner request, and an exception to [D37](#d37-field-qualification-before-new-portal-features).
The first time an app opens, it offers to show the way to a first message. The apps do all of it (D41), so no radio
needs new firmware.

- **Asked once.** The app records that it has offered before it shows the offer, so Skip, closing the app or a crash
  all end it. If that can't be saved, or a radio has been used there before, the offer never shows. It isn't kept in
  step between a person's phone and browser, so each offers it once. Erasing local data makes the app new again.
- **On the real pages.** A small card names the next step and opens the page for it. Nothing is covered or locked, and
  each step has Skip.
- **Four steps:** connect, set up, say hello on Public, go private. A step is ticked when the radio has done it, so
  someone who already knows the way isn't held up.
- **For someone with no radio too.** It asks what they have, then points to the installer or opens the demo.
- **The same rules and words in every app.** `agents/web/getting-started.ts` has them, and is copied to the phone app
  like the protocol code.
- **Other questions wait.** Private message setup holds until the hello is sent. The phone asks to send notifications
  once messages can arrive, not on the first screen.

Not chosen: a slideshow, which people swipe past before they can use any of it, and dimming the app around one button,
which gets in the way of someone exploring.

### D89. Up to 5 radios on Long range, 7 on Fast
Dec 31 · **Adopted**. The owner chose the numbers after a simulation. Until now a message passed through 3 radios at most,
on both settings.

- **7 is all the header has room for.** More needs a new frame format.
- **5 on Long range, because of time.** Its frames are ten times as long. Over six or more radios the answer came back
  after the sender had tried again, so a quarter of the messages that arrived were reported as failed.
- **A slightly longer wait before trying again,** on Long range only. With the old wait, 5 radios were right at the edge:
  about one message in twenty was reported as failed with no losses at all.
- **No setting.** The right number follows from the range setting, and a wrong one is hard to notice.
- **Seven places for names (D86),** so a route is never shown with radios missing. An answer that shows its route is 12
  bytes longer than before.
- **Why firmware.** The sender's radio sets the limit in every frame (D41).

Not chosen: 7 on Long range with a much longer wait, which makes every lost message slower to repair. It can be looked at
again after a test with several real relays. This was adopted on simulation alone. Details: [Routing and resource
acceptance gates](../reference/radio-protocol.md#routing-and-resource-acceptance-gates).

### D90. One switch for a repeater
Dec 31 · **Adopted**. The owner asked for a simplified fixed mode that makes a repeater easy to set up, configure and
maintain. The details are Claude's choices. Before it, a repeater took settings on several pages, and a wrong
one was only noticed when nothing got through.

- **One switch in the radio, not a preset in the app.** It survives power cuts and works the same from every app.
- **Fixed settings, worked out and not stored.** The stored ones wait, so turning it off gives everything back.
- **Only what can't be guessed is asked:** its name, and who it works for if there is a team. Range is shown, because a
  mismatch is the likeliest mistake.
- **High power, no Boost.** Boost allows only 1% of the time for sending, which would stop a busy repeater.
- **It takes no messages.** Nobody is there to read them, and a delivery tick would be false.
- **A team's repeater is a relay only (D50),** so a stolen one gives no messages away.
- **It repairs itself.** A radio chip that stopped used to stay silent until someone came. That repair is on every radio.
  Until January 1, 2027 it could not work on the ESP32 boards after a late SPI transfer, because their bus code refused
  every later reset. The T-Beam's driver also gained the checks that find a chip which answers but hears nothing.
- **Check** asks for battery, running time and packets passed on. It reuses the link test (D66), so it reaches one hop
  and costs one short frame each way. It goes in the open, because a repeater that restarted has nobody's key.
- **It replies to discovery with no app attached,** in Open mode. Without that, its owner couldn't find it.
- **Why firmware.** Only the radio can hold to this with no app near.

Not chosen: changing its settings from a distance, which needs a way to prove who is asking; a check through other
radios; and a check on a team's repeater, which needs the relay status in the [rotation
design](rotation-design.md). A sleep mode is separate work.

### D91. Updates without a cable
Jan 1, 2027 · **Adopted**. The owner asked for updates without a cable on every board, from the apps, as Meshtastic and
MeshCore have. The details are Claude's choices.

- **Over the link the app already has,** for someone near the radio. An image is about 600 KB, which is far too much for
  the mesh. Neither of the other two sends firmware over LoRa.
- **Our own protocol, not each chip maker's.** Meshtastic and MeshCore use Nordic's update service on nRF52840 boards,
  which Chrome blocks for web pages and which needs Nordic's app or library. MeshCore's ESP32 boards open a Wi-Fi
  network and a web page. One way for six boards keeps the paired, encrypted link, works from both apps and over USB,
  and needs no Wi-Fi code.
- **Someone has to be at the radio.** An update can replace everything that protects the keys, so being paired isn't
  enough: it takes a cable, the button held for 5 seconds, or a switch that was turned on with one of those. The switch
  is for radios out of reach and for the RAK4631, which has no button.
- **The radio checks, not only the app:** the whole image against its SHA-256 after reading it back from flash, the board
  and version the image names, and that it isn't older, because older firmware may not read the settings.
- **ESP32 boards go back by themselves.** They write the second app slot and keep the first. New firmware has to have its
  storage, radio and Bluetooth working for 3 seconds within 90, or the bootloader returns to the old one. It was
  15 seconds until a Heltec V4 showed that opening its USB port restarts it, which ended a good update.
- **nRF52840 boards can't go back.** Their bootloader starts one place only, and replacing it is ruled out. The image is
  kept whole in the upper half of the app area and checked there, then copied over the running firmware, which takes
  about 10 seconds. Losing power in that time needs a cable. An interrupted transfer does no harm.
- **Why firmware.** Only the radio can write its own flash (D41).

What it asks of later versions: firmware on trial must not save anything in a new format before it has proved itself,
because the older one couldn't read it after going back. An nRF52840 image has to stay under 372 KB.

Not chosen: Wi-Fi, which would be faster but needs the phone to change networks; and updating a radio through the mesh.
Images are not signed yet (Q10), so a person who holds the button can install anything, as with a cable.

### D92. A repeater says that it is one
Jan 1, 2027 · **Adopted**. Owner decision, after a repeater showed up as someone to message. Until now an app learned
that a radio was a repeater only when someone checked it.

- **In its discovery reply,** as control version 3. The version number carries it, so no byte is added on the air and the
  name keeps its full length. The USB row gets an optional `repeater`, which older apps ignore.
- **Older radios drop that reply,** because they refuse control versions they don't know. Every radio has to be updated to
  find a `v0.20.0` repeater. That is allowed before core v1 (D42), and adding a byte to version 1 would have broken the
  same radios.
- **The apps remember it,** and never offer to message or share a location with a repeater. An old conversation with one
  can still be read.
- **No flag doesn't mean a person.** It may be older firmware. Only a check answered as an ordinary radio removes the mark.
- **Anyone can claim it.** A discovery reply isn't signed in Open mode, as with names. The worst case is a person listed
  as a repeater, until a check says otherwise.
- **A team's repeater** is listed, and its card says that it can't be checked (D90).

Not chosen: a repeater that announces itself on a timer, which would use air that everyone shares.

### D93. One layout for every app
Jan 1, 2027 · **Confirmed**. Owner direction: things were "thrown where you best fits" and hard to find. The owner
reviewed the plan and approved it. It follows D63, which grouped the Device page by where a setting is stored.

- **Repeaters are apart from people** in Nodes, and not in Comms.
- **Test a connection is a tool,** reached from Device or from a radio's card. Checking another radio had been on the page
  that sets up your own.
- **Four Device groups, the same in every app:** This radio, People and privacy, Tools, This app.
- **"Radio" for the hardware** wherever people read, for now. The owner may pick another word.
- **New features are placed by written rules,** and a proposal says where a feature lives before it is built. The layout,
  rules and words are in [Where things live in the apps](app-layout.md).

Nothing was removed. Not part of this: changing a repeater's settings from a distance, and repeaters on the map.

### D74. Encryption assumes a new system
Dec 30 · **Confirmed**. Owner direction: nobody else uses the system yet, so a change to encryption does not
support older apps, older keys or older encrypted data. It applies D42 to the apps' encryption, and ends at
core v1 with it.

- **Nothing is carried over.** Removed with this decision: reading with an old Public key and the notice about it,
  showing open direct messages from apps without private ones, and the key password that came before the app PIN.
- **Unknown formats are refused, not repaired.** Something an app can't read says so.
- **Saved data is never erased for it.** An app still opens with what is saved. A key or message it no longer uses
  stays in storage, unread. Losing a private channel or its key needs the owner's approval first.

Kept, because they are not about old apps: replacing a wrong channel key (D70), the warning when a person's key
changes, copying a private key to a second device, and replay protection. Also kept, because removing them would
change a format, the firmware or team code: key numbers in codes and envelopes, channel IDs 1 to 7, the `heltec-`
form of node IDs, and dropping a team saved before rotation (D52).

### D34. Optional browser PIN and local wipe
Nov 2 · **Confirmed**; [D50](#d50-trusted-device-security-model) will require the PIN in team mode
and stay optional in Open mode. Supersedes the per-key vault screen. An optional, off-by-default 4–6
digit PIN unlocks all keys in this browser; it does not authenticate a device. A typed-`WIPE`
reset deletes this browser's local data only.

### D35. Map sharing over text messages
Nov 2 · **Adopted** (see D39). Map points and rectangles are shared as validated `RMAP1` JSON in
ordinary text messages, with no firmware or schema change. Recipients approve items from the
message card, or opt in to per-channel auto-add (D43). See [shared map items](../reference/map-sharing.md).

### D36. Declarative plugins only
Nov 2 · **Adopted**. Plugin manifest v1 is browser-local JSON that adds map item types
and settings. No scripts, HTML, URLs or network access. See [plugins](../guides/plugins.md).
Plugins that run code follow D40.

### D39. Keep RMAP1 map sharing for the prototype
Nov 3 · **Confirmed**. Shared map items stay `RMAP1` JSON inside ordinary text messages, with no
firmware change. Older agents show the JSON as text, which is acceptable while every agent is the
web portal and is updated together. A message content type and compact encoding (Q5) are
reviewed with the message-size question (Q3) after the range test, when the radio protocol may
change anyway.

### D40. Code plugins run in sandboxed iframes
Nov 3 · **Confirmed** (closes Q6). Plugins that run code, such as Weather Radar, ADS-B or an APRS
bridge, run in a sandboxed iframe on a separate origin and talk to the portal only through a
small message API. Their manifest declares the permissions they need (for example network
hosts, node positions or map layers), and the user approves them on install. Plugins never
receive channel keys, and get decrypted message content only through an explicit, separately
approved permission. A short design document covering the message API, permissions and update
review must be approved before any code-plugin implementation.

### D43. Per-channel auto-add for shared map items
Nov 3 · **Confirmed**; implementation planned after field qualification (D37). Each channel gets
an agent-local **Auto-add shared map items** setting, off by default. When on, valid items,
updates and removals received on that channel apply to the map without a prompt, so every agent
following the channel keeps the sender's latest version; message cards still show what changed.
Rules:

- Only the original sender of an item can update or remove it; others copy it and share their
  own version.
- Available only on channels where the agent requires encryption and holds the key, because
  senders on unencrypted channels, including Public, are not authenticated. Turning off
  required encryption turns auto-add off. Group keys still cannot prove which member sent an
  item, and the setting says so.
- Locally removed items are not re-added by later updates; those appear as message cards.
- Storage limits apply; when full, new items fall back to message cards.
- Delivery is best effort, with no history synchronization between agents.

Sharing also changes: the user must pick the channel explicitly, with no preselected channel.
See the [product requirements](plan.md#shared-map-items-and-plugins).

### D45. Channel identity independent of slot numbers
[D50](#d50-trusted-device-security-model) will encrypt channel IDs on air and relay all frames of a
team; the rest stands. Nov 3 · **Confirmed** (owner chose options 1 and 2 and approved the breaking change before core
v1, D42). Built in firmware `v0.3.0`. A channel was only its slot number (0–7) on air and keys were
tied to slots, so a node joining later had to match everyone's slot layout, and unrelated groups
using the same slot shared a channel.

- **Channel ID on air.** Each channel has a 32-bit ID in the radio header's existing 4-byte
  channel field, so the packet layout did not change. Slots are only where a device stores a
  channel. Public is ID 0; IDs 1–255 are reserved, with 1–7 used for channels converted from
  slot numbers (slot *k* becomes ID *k*) so upgraded boards keep their channels; new channels get
  random IDs of 256 or more. A device admits, relays and receives only channels in its table.
- **Invites.** The web agent shares a channel as an `RMCH1` text bundle with its ID, name and,
  when encrypted, its key; joining puts it in any free slot. The format is versioned JSON and
  ignores unknown fields, so a QR form or more fields can be added later.
- **Consequences.** USB adds a `channelIds` field (capability-gated); storage adds record 6;
  encrypted payloads move to the RME2 envelope with a 4-byte channel ID, and RME1 is no longer
  accepted. The 32-bit width is fixed by the header; widening it later would need a new radio
  version. IDs are visible on air, like slot numbers were, so they are not secret. Removing a
  channel empties its slot and keeps its history and key in the browser, so an invite restores it.
  Public cannot be removed.

Details: [radio configuration](../reference/radio-configuration.md#channel-ids),
[protocol](../reference/protocol.md#channel-ids-v1-d45),
[persistence](../reference/persistence.md#channel-ids-record-6),
and today's [channel messages](../reference/messaging.md#channel-messages), which replaced RME2 (D79).

### D54. Portal and firmware installer on GitHub Pages
Nov 7 · **Confirmed**. Owner direction. Every push to `main` that passes CI publishes the web portal
at `web/` and a browser firmware installer at `flash/`, on GitHub Pages, at no cost. The site root
is the project's landing page (owner direction, November 8; the portal was at the root before). The
installer is its own page (`agents/flasher/`), not part of the portal, because flashing takes over
the USB port and restarts the board. It uses Espressif's `esptool-js` and repeats the updater's
checks (D16): published SHA-256 hashes, chip, flash size and security state, four images only,
settings, pairings and keys kept, no erase or eFuse change. CI validates each firmware build with
`tools/update-firmware.py` before publishing it, so the site only serves what CI built from that
commit. The firmware is unsigned prototype firmware; signing stays open (Q10). Deploying from
`main` rather than from release tags was the owner's choice, so the installer always offers the
latest `main`. See [Development and CI](development.md#github-pages).

### D49. Web portal follows the mobile app
Nov 4 · **Confirmed**. Owner direction: the portal should look like the Reaper Mesh mobile app and support everything
it does, including channels and QR creation. This is an owner-directed exception to the pause on new portal features
(D37). It adds no firmware, radio or USB change, and no storage or wire format change, so the field qualification plan
is unaffected (D41).

- **Same formats.** QR codes carry the existing `RMCH1` invites and `RMKEY1` bundles (D45), so the app and the portal
  read each other's codes.
- **Portal features kept.** Search and filters, PIN protection, plugins, and recovery tools have no mobile equivalent
  and stay. Renaming a channel and Reset Public also stayed until D72.
- **Mobile features adapted.** Following the phone becomes following this browser, with the same limits. Bluetooth
  scanning becomes the browser's chooser, and USB stays alongside it. Swiping a row becomes a trash button, shown on
  hover or focus for conversations and always on a touchscreen.
- **Earlier removals reversed.** Following the app brings back deleting a sent message and a conversation, and a way
  to show a node on the map from its thread, which the portal removed on November 3. The portal keeps its confirmation
  before deleting all of a conversation's messages, which the app does not ask for.
- **Not carried over.** Orientation lock has no equivalent in a browser tab. Keeping the screen on was left out at
  first because a desktop browser is not mounted on a rig; D59 adds it for a laptop in a vehicle.
- **Rejoin on load** is on by default, as on the phone, and can be turned off. Unlike Bluetooth, opening a USB port
  can restart a board, so this default is one to revisit after use.
- **New dependencies.** `qrcode-generator`, `jsqr`, `lucide` and `mgrs`, all permissive and with no transitive
  dependencies. See [third-party notices](third-party-notices.md).

See the [web portal guide](../guides/web-portal.md).

### D59. Map field tools in the portal and desktop app, for a laptop in a vehicle
Nov 20 · **Confirmed**. Owner direction: keep the portal and desktop app in step with the mobile app's November 7 to
20 features, bearing in mind that the desktop app may run on a laptop in a vehicle. Under D49, this is an exception to
the pause on portal features. It needs no firmware, radio, USB or wire format change (D41). The new data lives in
local storage under new keys only.

- **Carried over from the app.** Follow mode on the locate button, a heading, speed and elevation readout while
  following, bearings in degrees or NATO mils, a true or magnetic north setting for the heading, keeping the screen on
  while following, breadcrumb trails (an hour-long fading trail for each node, and a recorded track for this computer
  that can be saved as GPX and cleared), Alpha 1 walking a loop in the demo, and message notifications (sender only by
  default, full text, or off).
- **Adapted.** Leaflet cannot rotate the map, so follow mode stays north up and the position dot gets an arrow for the
  way it faces or travels; there is no heading-up step. Laptops have no compass, so the heading comes from the
  direction of travel while moving, or from the compass on a phone or tablet. Browsers give no declination, so the
  portal computes it with NOAA's World Magnetic Model (WMM2025, public domain). Browsers report height above the
  ellipsoid, which the app corrects with a geoid model the browser lacks, so elevation shows only from a USB GPS. A
  track records only while the page is open, and a browser may pause location in a hidden tab. Keeping awake also
  covers recording, because a sleeping laptop records nothing.
- **Added for vehicles.** A USB GPS receiver (NMEA 0183) can be this computer's location source, read through Web
  Serial in Chrome and Edge and through the desktop app's serial bridge. It is remembered and reconnects after being
  unplugged. It also feeds "follow this browser" for the device's position. The radio's reconnect skips the receiver's
  port.
- **Desktop app.** Two Rust crates: `keepawake`, which keeps the display and computer awake (system web views do not
  all offer the Screen Wake Lock API, and it would not stop sleep), and `tauri-plugin-notification`, which provides
  the standard Notification API in the web view. The page gains only the plugin's permission check, permission request
  and notify commands. Clicking a desktop notification does not open the conversation.

See the [web portal guide](../guides/web-portal.md#following-trails-and-tracks) and [Desktop
app](../guides/desktop-app.md).

### D63. One General page for the settings stored on a board
Dec 10 · **Confirmed**. Owner direction, after setting up a new board showed that settings were hard to find and were
saved in four different ways. It is an owner-directed exception to the pause on portal features (D37), like D49. It
changes only how the portal lays settings out and saves them: no firmware, radio, USB or storage change (D41).

- **One rule for saving.** General is the only page with Save. It holds every setting stored on the board, and one
  save writes them all as one revision-checked configuration. Every other page acts at once.
- **Sections in setup order.** General has Identity (name, region), Radio (mode, power, boost, relay), Position,
  Discovery, and Screen and light. The separate Radio, Position, Discovery and Screen pages are gone. Region and radio
  mode are in one draft, so a new board reaches US and Mesh in a single save.
- **Pending is always shown.** Edited sections are marked, a bar names what is not saved yet and what the last save
  did, and unsaved changes are kept when the page is left instead of being dropped.
- **Radio network stays a page**, linked from the Radio section, because its buttons act at once on keys and need a
  cable or the device button.
- **The Device list is grouped** by where a setting lives: On the device, This app, Tools.
- **A Finish setting up card** on the Device tab lists a new board's steps in order (region, radio mode, radio
  network, name) until it has a region and is in Mesh.
- **The mobile app follows this layout** (D49). It is built in another repository (D48), so the layout it should match
  is written in the [web portal guide](../guides/web-portal.md#device-settings).

### D48. Mobile apps are built outside this repository
Nov 4 · **Confirmed**. Owner direction. This repository holds firmware, the protocol and the web
portal, and documents how a mobile app connects; it contains no mobile app (D41). See
[Connect a mobile app](../guides/mobile-apps.md). The app's fixes and test results are kept with the
app, so this repository records a phone result only when the owner reports it.

### D47. Bluetooth link with physical-access pairing
Nov 4 · **Confirmed**; [D50](#d50-trusted-device-security-model) requires a cable or a button-opened window for key
fills, built in `v0.8.0`, and will require a host key for sessions on provisioned radios. Owner request, so a mobile
app can act as an agent. Bluetooth carries the same framed bytes as USB, because a phone cannot use USB and no agent
or plugin can add a transport to the device (D41). There is no radio protocol, USB schema or settings record change.
The owner requires that a device is never open to random connections: creating a connection needs physical access.
Owner choices: a 5-second hold on the main button opens pairing and a 15-second hold forgets all paired devices;
Bluetooth stays off until the first pairing and then accepts paired phones only, with no off switch for now; a paired
phone has the same access as USB. Passkey on the device screen with LE Secure Connections only; at most four paired
devices. One host owns the session at a time, and the newest hello wins. Rotating private addresses are not
implemented, so the fixed random address can be recognized over time. The firmware now runs in its own task, because
Bluetooth reserves early memory on the classic ESP32 and the startup task could not get a 24 KB stack. See [Bluetooth
link](../reference/bluetooth.md).

Nov 4 update (`v0.6.0`): at the owner's request the web portal connects over Web Bluetooth and starts
pairing from Settings. A USB host can now open the window and read the passkey, because a cable is
also physical access; this needs firmware because no agent can open the window otherwise (D41). The
firmware accepts it only on the USB link, so a paired phone cannot admit another device. This also
gives boards without screens a route. USB and Bluetooth share one history in the portal, because they
reach the same device. Safari has no Web Bluetooth and Brave may need it turned on.

### D46. Transmit power levels
Nov 4 · **Confirmed**; [D66](#d66-long-range-by-default-and-the-field-test) makes high the default and changes the
airtime limit. Owner request. Transmit power is low, medium or high instead of a dBm number, because a person choosing
power needs the choice and not the radio's scale. Low is the radio's minimum, high its maximum, medium halfway between
them in dBm. The default is medium with boost off.

- **Range.** This replaces the 0–10 dBm development bound with each radio's full range, so the
  Heltec reaches +22 dBm and the T-Beam +17 dBm, or +20 dBm with boost. The limit that remains is
  the airtime budget. Neither is a compliance determination, and output has not been measured.
- **Boost.** Only the SX1276 has it (its high-power mode). It adds about 3 dB at every level rather
  than being a fourth level. The SX1262's receive boost is a different feature and is not used.
- **Firmware, not an agent.** The device owns the radio and the per-board values, so an agent cannot
  do this (D41). The wire carries the level; the dBm stays in the driver.
- **Consequences.** A breaking change approved under D42: `txLevel` replaces `txPower` at the same
  tag, `txBoost` is added, and storage adds record 7. Stored dBm values are not converted, so an
  upgraded board moves to medium, which raises a board that was at 2 dBm.

Details: [radio configuration](../reference/radio-configuration.md#transmit-power),
[protocol](../reference/protocol.md#transmit-power-levels-d46),
[persistence](../reference/persistence.md#transmit-power-levels-record-7).

## Priorities

### D37. Field qualification before new portal features
Nov 3 · **Confirmed**. Pause new portal features until three-node relay and an outdoor range
test pass on real hardware. Portal work is limited to bug fixes and native QA meanwhile. Relay
is the product's core promise and has only been simulated; problems found in the field could
change the radio protocol, which is cheaper before more features depend on it. See the
[field qualification plan](field-qualification.md). D49 is an owner-directed exception. D50 places
the new radio format ahead of these tests, so they describe the frames that ship.
