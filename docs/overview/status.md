# Current status

Last updated: January 1, 2027.

This page answers one question: **what works right now, and how do we know?** Edit it in place
when that changes. Plans belong in the [roadmap](roadmap.md) and release notes in the
[changelog](changelog.md).

> [!IMPORTANT]
> Reaper Mesh is a development prototype, not a production or certified release. "Verified on
> hardware" below means tested on two real boards on a bench, not in the field.

## At a glance

| Phase | State |
| --- | --- |
| 1 — Working communications | **Complete.** Two boards exchange messages with acknowledgments, and three boards relay on a desk. Relay with separated boards, range and power-cut tests are still open release gates |
| 2 — Discovery and field portal | **Active.** Discovery and fixed positions work on two boards. GPS is deferred. New portal features wait for field testing, unless the owner asks for one |
| 3 — Encrypted channels | **First version works** on two boards, including recovery from interrupted uploads. A security review is open |
| 4 — Device screen and power | **In progress.** Screen pages, buttons, screen settings, battery display and a status LED are built. Sleep modes are not |

## What works

**Hardware** means tested on the physical boards. **Host** means automated tests on a computer.

| Area | What is built | Verified on hardware | Not yet verified |
| --- | --- | --- | --- |
| USB link and settings | Versioned handshake, capability checks, revision-checked atomic saves, query-only recovery | Saves and reconnects from a real browser; recovery from a lost reply, a duplicate and a reset | Power cut, pulling the cable at random, long soak |
| Messages | 1,024-byte text, bounded queue, five distinct outcomes, inbox, browser journal | Direct delivery with acknowledgment in both directions between two boards | Long-term loss and latency; field use |
| Mesh relay | Bounded managed flooding through up to 5 radios on Long range and 7 on Fast (D89), with duplicate suppression; origins space fragments so relays can forward them; a desk relay test build (D56) | Three boards on a desk: in Open mode nothing passes with relaying off; one-frame and 1,024-byte direct messages acknowledged both ways and broadcasts delivered once both ways through the relay. The same in Team mode with the relay as a member and holding only the relay key, and key rotation through the relay, including catching up after it was away | More than one relay, which is only simulated; separated boards and range; a team since `v0.14.0` |
| Repeater mode | One switch with fixed settings, a check from a distance with battery and running time, and recovery from a stuck radio chip or main loop (D90). Since `v0.20.0` it says that it is a repeater when it is found, and the apps list it apart from people (D92) | December 31, `v0.18.0`, a Heltec V3 as the repeater on a desk, in Open mode on Long range. With a V4 and T-Beam that ignored each other: 60-byte and 1,024-byte direct messages and Public both ways, one copy each, and four private frames whose route named the V3. With normal firmware: Check from both, a message to the repeater not confirmed, and its settings unchanged when turned off | Everything new in `v0.20.0`, which is on no radio yet; a check or messages over a distance, a long run on solar, a real radio chip fault, a team repeater, the T1000-E and RAK4631 |
| Learned routes | Private messages between two people find a route and then go only through the radios on it, with a fall back to every radio (D85). The sender can turn on seeing which radios a message went through (D86) | December 31, `v0.16.0`, a V4 and a T-Beam on a desk over USB: all ten private frames arrived, five each way. Every one after the first followed a learned route straight there, and each of the eight that asked got its route back. With `v0.18.0`, private frames both ways through a V3 followed a learned route through it, and the route shown named it. Otherwise simulated, with up to 40 radios on both range settings | More than one relay; the route line in an app with a real radio. An earlier run lost the V4's USB session three times, and one of its eight frames wasn't seen to arrive. Neither happened again with the owner's phone off Bluetooth, which fits the phone taking over the V4 |
| Radio | Radio format version 3 (D77), SX1262, SX1276 and LR1110 drivers, shared airtime budget, low/medium/high power, T-Beam boost | Direct delivery at every power level, with and without boost; settings kept across a reset | Range, coexistence, measured output power |
| Channels | 8 slots with 32-bit on-air IDs, QR invites, remove and reset | Joining by invite into different slots; a non-member cannot see or send; channels survive a reset | Relay on a channel; the channel screens in a native browser over USB |
| Discovery and position | Beacons, manual discovery, rate-limited replies, saved fixed position, opt-in sharing | Two-board discovery, silence when opted out, periodic beacons, position exchange and persistence | Native browser QA of these controls |
| Channel encryption | XChaCha20-Poly1305 group keys in the app; boards carry ciphertext only | Messages encrypted with a channel key both ways; faults during upload never resend, duplicate or leak plaintext | Restart during transmit, real cable pull, relay, security review |
| Hidden headers, signatures and random IDs | Radio format 3 hides channel, sender and recipient; channel messages are signed; radios have a random, resettable ID (D77 to D83) | Heltec V4 and T-Beam on Open mode (December 30): updated from v0.13.1 with settings and IDs kept; a direct message each way between the portal and the iPhone app, delivered and with keys confirmed | A message with the hidden header confirmed on air, private channels, teams, erase and new ID on real radios, range, the other four boards; outside security review |
| Private direct messages | A key pair for each radio in the app, Noise K, key swap, changed-key warning, QR check, delivery receipts (D73) | Exchanged between a Heltec V4 and a T-Beam over the air, from the portal over USB (December 30) | Two apps on one radio, a phone and a browser together, security review |
| Reactions | Six reactions on Public, private channels and direct messages, sealed and signed like the message, with no firmware change (D84) | Nothing yet. Tested on a computer and with the simulated device | Any reaction between real radios, how fast one arrives, what a burst of them does to a busy channel |
| Public with Meshtastic and MeshCore | Heltec V4 only, off by default, with a warning in the web portal (D75) | On the V4 with the T-Beam beside it, at low power (December 30): 20 messages each way with Meshtastic 2.8.4 (19 and 20 arrived) and with MeshCore (all arrived). About 5 of 100 Reaper messages missed with the switch on, none with it off | Range with the switch on, busy networks, the switch in the phone app on a real radio, the other boards (not built) |
| Team networks | Open mode or a team; relay key stored, team key in memory; automatic key rotation with epoch proofs | Team membership, wrong-key and other-network rejection, restart behavior, and rotation on two boards and through a relay on a desk; set up and rotated through the portal by the owner | Rotation after the interval actually elapses, power cut during a key change, key changes over Bluetooth, security review |
| Bluetooth | Physical-access pairing, LE Secure Connections only, four paired devices, Web Bluetooth in the portal | Pairing, connecting, messaging and reconnecting after a firmware install, from the portal (owner-reported) | A wrong passkey; effect on LoRa timing. Phone results belong to the mobile app's repository |
| Device screen, buttons and LED | Startup screen, pages, button gestures, screen timeout, wake on message, battery display, status LED (off by default) | Confirmed by the owner on the Heltec V3 and T-Beam; settings round trip and persist over USB | Heltec battery voltage against a meter; the LED toggle in a native browser |
| Web portal | Comms, Map, Nodes and Device tabs, laid out like the phone app (D93); one General page for every setting stored on the board, saved together, with a setup card for a new board (D63); a board's position can follow this browser, chosen for each board and never applied to another; channels with QR codes; reconnect; optional PIN; local wipe; JSON plugins; map follow mode, node trails, track recording, USB GPS and message notifications (D59). Published at <https://reapermesh.com/web/> from `main` (D54) | Earlier versions in native Brave over USB; team setup, messaging and discovery on two boards (owner-reported) | The current interface on a real device for Bluetooth, the camera scanner and browser location; D59's follow, tracks, notifications and a real USB GPS receiver; the layout in D93, the General page and setup card (D63) and per-board following on a real board, which were checked against the simulated device; the December 29 bug-hunt fixes (wrong-board check, background tabs, key limit, interrupted wipe), checked in Chromium against simulated boards only |
| Offline maps | Downloading an area in every app, and switching to it without internet; the web app opens without internet (D87) | Needs no radio. Used with the internet cut off in Chrome and the iOS simulator | A real phone, Android, Safari, Firefox, the desktop app, a long trip without internet |
| Desktop app | Tauri 2 app for macOS, Windows and Linux with the portal and installer unchanged, a Rust USB serial bridge behind a Web Serial shim, and a tag-driven release workflow that publishes installers, firmware zips and checksums (D58); keeping the computer awake and system notifications (D59) | On the owner's Mac (November 17): the app builds (5 MB), lists both boards' USB ports in its own picker, connects the portal to the T1000-E with a live session (radio, power, nodes and packet counts), and opens the installer with its firmware list | Installing firmware from the app; keeping awake, notifications and location in the app (D59); the Windows and Linux builds; the release workflow, which has not run yet; Bluetooth (not built) |
| Updates without a cable | New firmware over the app's own link, from the web, desktop and phone apps, with the button or a switch as permission, and a return to the old firmware on ESP32 boards (D91) | January 1, `v0.19.0`, a Heltec V4 over USB with `tools/hardware-firmware-update.ts`: a whole image in 15 seconds; a session dropped at 40% that carried on; another board's image refused; an image built to crash, after which the board ran its old firmware again. The bootloader's record showed the new copy accepted, and the settings were unchanged. The same day, the same V4 over Bluetooth from the iPhone app, with the website's image: read back over USB, its other slot held exactly that file, and the bootloader's record showed it accepted. Host tests for the radio's side, and both apps against the simulated radio | How long an update takes over Bluetooth; a dropped Bluetooth connection; the web app over Bluetooth; the switch over Bluetooth; power loss; every other board, above all the nRF52840 boards' final copy |
| Firmware updates | Manifest-checking USB updater that keeps settings and keys; a browser installer at <https://reapermesh.com/flash/> with the same checks, serving the CI builds of `main` for every board in the [board list](../boards/README.md) (D54) | Many installs with the USB updater on the ESP32 boards; T1000-E installs and updates through the installer's serial DFU, including from the installer page; on a second T-Beam (December 10), the installer's ESP32 checks and write, run through esptool-js from a script against the published `v0.12.0` images | The installer page itself on an ESP32 board in Chrome; the leave-page warning and stalled-download check on a real install; an interrupted cable install, signed releases |

## Boards

Each board's own facts are on its [page](../boards/README.md); this table is what has been tested
on each. **Experimental** boards have not yet exchanged radio messages with the others.

| Board | Status | Verified on hardware | Not yet verified |
| --- | --- | --- | --- |
| [Heltec WiFi LoRa 32 V3](../boards/heltec-v3.md) | Supported | Everything in the table above, as the main bench board: messaging, relay, channels, discovery, team networks, Bluetooth, screen and LED, USB updater installs | Battery voltage against a meter; the browser installer on this board |
| [Heltec Wireless Stick V3](../boards/heltec-stick-v3.md) | Supported | Over the air with the T-Beam: direct both ways with acknowledgment, Public and channel broadcasts, invites, encryption, discovery both ways. Over USB: identity, SX1262 probe, local delivery, settings storage. The owner confirmed the compact screen shows content (D55) | Every compact page and the pairing passkey on screen; Bluetooth pairing; the LED, battery voltage and button gestures; installing from the browser installer |
| [Heltec WiFi LoRa 32 V4](../boards/heltec-v4.md) | Supported (owner decision, D64) | Builds (D64). On the owner's unit (December 10), read-only over USB: an ESP32-S3 with 2 MB embedded PSRAM and 16 MB flash, running Heltec's `heltec_wifi_lora_32_V4` factory test image. Installed on that unit the same day with the command-line updater (all four images verified by the ROM); after reset it answered `hello` and `sync` over native USB with firmware `heltec-v4-reaper-mesh-v0.12.0` and an empty configuration. On December 29 the build with the radio gate open was installed with the command-line updater: the SX1262 probe passed with the front-end amplifier powered, receive mode ran (no frames heard, none sent), and settings survived a restart. The same day `v0.13.0` was installed: settings kept, moved to Long range, radio receiving. Since then: Public and direct messages both ways with the T-Beam, from the portal over USB and from the iPhone app over Bluetooth (owner-reported), and field tests at up to 1,184 m from a truck. Host tests for the updater's 16 MB checks | The browser installer on the V4, its screen pages and button gestures, the LED and battery, and measured output power |
| [LILYGO T-Beam V1.2](../boards/tbeam-v12.md) | Supported | Messaging, relay, channels, discovery, team networks and screen with the Heltec V3; every power level with and without boost; battery percent and plugged-in indicator | Measured output power; GPS (deferred) |
| [Seeed SenseCAP T1000-E](../boards/t1000-e.md) | Experimental | On the owner's unit (November 17): a first install over Meshtastic and updates, from the installer page (owner-reported) and with `tools/hardware-nrf-install.ts`; USB sessions; the LR1110 probe (TCXO at 1.6 V, no errors); US receive mode; settings kept across reconnects, updates and restarts; a phone paired over Bluetooth and the app connects and sends messages through it (owner-reported) (D57). Host tests for the LR1110 driver and the DFU protocol | Transmitting and radio links with the other boards; the LED, button and battery voltage; PSA Crypto against the frame fixtures on the board |
| [RAKwireless WisBlock RAK4631](../boards/rak4631.md) | Experimental | On the owner's unit (December 10), with the installer's DFU code run from `tools/hardware-nrf-install.ts`: a first install over Meshtastic 2.5.8 and an update started by the 1200-baud restart, neither touching the bootloader (0.4.3) or SoftDevice (S140 v6.1.1); the identity request answers `rak4631-reaper-mesh-v0.12.0`; the SX1262 probe passes (TCXO at 1.8 V, no errors); US receive mode, where it counted one valid frame from an unidentified transmitter; settings kept across the update (D62). Reproducible build. Host tests for the DFU protocol | The installer page itself; transmitting and radio links with the other boards; Bluetooth pairing; the LED; battery measurement (not built); PSA Crypto against the frame fixtures on the board |

## Website and mobile app

The website is live at <https://reapermesh.com/> (checked November 8): a landing page at the root, the web portal at
`/web/`, the firmware installer at `/flash/`, and the mobile app, support and privacy pages the store listings link
to. HTTPS works, and `www`, plain `http` and the old `justingreerbbi.github.io/reaper-mesh/` address redirect to it.
The installer serves `v0.14.0` for all six boards, built by CI from `9165695` (checked December 31). `v0.15.0` and
`v0.16.0` have not reached it, because the checks on GitHub failed for both and the site only deploys when they pass.
The cause of the last failure, a firmware test that no longer compiled, is fixed on `main`. Installing from the live
installer onto a board has not been reported yet. Range results are under [Field qualification](#field-qualification).

The iOS app is live on the [App Store](https://apps.apple.com/us/app/reaper-mesh/id6832375918), and the
site's App Store buttons link to the listing. The version there is 1.1.6 (November 10, checked
December 31). It is from before the range setting, private direct messages, private location and signatures, so it
can't exchange direct messages with the current apps. The version with them runs on the owner's iPhone and
is not in the store yet. The Google Play button says "Coming soon" until the Android app is approved. The
app is developed in its own repository (D48), which is not public and holds its test results.

**The desktop app has no download.** No release with its files has been published (checked December 31), so
the download page says "Coming soon".

## Development boards

These are the maintainer's bench boards. Settings change often during testing, so always read
the current settings from the board rather than this table.

| Board | Firmware | Port |
| --- | --- | --- |
| Heltec WiFi LoRa 32 V3 (ESP32-S3, SX1262, US/915) | `heltec-reaper-mesh-v0.11.1` | `/dev/cu.usbserial-0001` |
| LILYGO T-Beam V1.2 (ESP32, SX1276, AXP2101, US/915) | `tbeam-reaper-mesh-v0.11.1` | `/dev/cu.wchusbserial57700003341` |
| LILYGO T-Beam V1.2, second unit (ESP32, SX1276, AXP2101) | `tbeam-reaper-mesh-v0.16.0`, a local build of `16fd5fe` (December 31) | `/dev/cu.wchusbserial57700003121` |
| Heltec Wireless Stick V3 (ESP32-S3, SX1262, US/915) | `heltec-stick-reaper-mesh-v0.11.1` | `/dev/cu.usbserial-0001` (the same name the Heltec V3 gets) |
| Seeed SenseCAP T1000-E (nRF52840, LR1110, US/915) | `t1000e-reaper-mesh-v0.11.1` (local development build) | `/dev/cu.usbmodem2101` |
| Heltec WiFi LoRa 32 V4 (ESP32-S3R2, SX1262 with a front-end amplifier, US/915) | `heltec-v4-reaper-mesh-v0.16.0`, a local build of `16fd5fe` (December 31). Before that `v0.13.0`, a local build of `125569f` (December 29), hardware 4.3; the factory test image's first 2.6 MB are backed up | `/dev/cu.usbmodem101` (the name the RAK4631 gets when it is plugged in instead) |
| RAKwireless WisBlock RAK4631 (nRF52840, SX1262, US/915), base board not identified | `rak4631-reaper-mesh-v0.12.0`, a local build of the `feat/rak4631` branch (December 10, replacing Meshtastic 2.5.8) | `/dev/cu.usbmodem101` |

The Heltec V3 and T-Beam run local development builds on `9e17ca9` with uncommitted changes
(November 7), and both antennas are owner-confirmed. The Wireless Stick V3 runs a local
development build of `02db7a5` with its radio gate opened (November 8); its US/915 model and
antenna are owner-confirmed. The T1000-E's US/915 MHz model and built-in antenna are
owner-confirmed (November 17), and the RAK4631's US/915 MHz model and LoRa antenna (December 10)
and the Heltec V4's 915 MHz model and antenna (December 29).
The RAK4631's Meshtastic flash is backed up in `build/backups/` (from its bootloader drive's
`CURRENT.UF2`, `0x1000`–`0xea000`), and so is the Heltec V4's factory flash (`0x0`–`0x290000`, read
with esptool).

## Field qualification

New portal features are paused until these pass, unless the owner asks for one. Procedures are in the
[field qualification plan](../contributing/field-qualification.md).

| Test | State |
| --- | --- |
| Three-node relay | **Desk runs pass** in Open mode, in Team mode, with a relay-key-only relay and for key rotation through a relay, after a fragment-spacing fix. Separated boards are next ([details](../contributing/field-qualification.md#1-three-node-relay)) |
| Outdoor range | A walk on Fast with `v0.12.0` (December 29, owner-reported) lost contact at 223 m. On Long range the same day: 461 m and 393 m on foot with `v0.13.0`, then, with `v0.13.1` on the V4 and an external antenna on a truck, 1,184 m, and 1,521 m with the T-Beam 25 feet up in a tree (all owner-reported). Antennas and T-Beam placement differed between runs, so these are not a firmware-only comparison. The far limit is now the V4 hearing the T-Beam, which sends about 12 dB less power by nominal figures |
| Power loss and interrupted flash | Not started |
| 24-hour soak | Not started |

## Automated checks

`npm run check` passes all 708 tests on macOS (December 31): strict TypeScript, generated-schema and vendor checks,
compiler-backed host tests and the web and installer builds. CI runs these plus the standalone firmware tests,
formatting, shell lint and all six board builds. `npm run check` doesn't build the standalone firmware tests, so run
those too after a firmware change: all 210 pass on macOS (January 1). CI last passed on `main` at `9165695`; see
[Development and CI](../contributing/development.md).

## Not started or deferred

- GPS on the T-Beam (deferred by the owner).
- More than one board at a time in the browser (needs per-device journaling).
- Code plugins such as weather radar, ADS-B and APRS (needs the sandbox design first, D40).
- Processor sleep modes.
- EU transmission and other boards.
- Signed releases, automatic rollback and a published support policy.
- The rest of the security model (D50): rekeying and relay status (step 2b), background
  delivery in the mobile app (3), the team roster (4; its private direct
  messages are built, D73), a channel ratchet (5; signed senders are built, D79), full team
  flows (6) and host key and release hardening (7). See
  [Security architecture](../contributing/security-architecture.md). No independent security
  review has started.

## Known hardware quirks

These all recovered, and they are inputs to future soak and interruption testing.

- Opening the Heltec's CP2102 USB port resets the board, so the app waits for it to boot.
- The macOS serial driver has occasionally refused to open either board until the USB cable was
  reconnected at the computer.
- One Heltec install stopped at 70%. Running the same install again succeeded.
- The Heltec V4's USB link stopped answering twice while a test tool repeatedly reconnected to it
  (December 29), and once more right after a `v0.13.0` install. Several hundred other reconnects
  worked. It happened four more times on December 30, three of them
  soon after an install. The board itself kept working: it answered link tests over the radio while USB was
  silent. The cause is not known. A USB port reset from the computer has brought it back, and the last time
  opening the port again was enough; replugging the cable should too.
- A T-Beam went silent until its USB cable was replugged (owner-reported, January 1). The cause was not seen. Two gaps
  that could cause it are closed in the code, tested on a computer and not yet on a radio. If it happens again, read the
  screen's Debug page before unplugging: a `RADIO` line there says what the radio chip did.
- If the startup logo ever appears when a message arrives, the board restarted. Check the reset
  reason on the screen's Debug page.
