# Changelog

What changed in each release, newest first. Firmware images are named
`{board}-reaper-mesh-v{version}`, for example `heltec-reaper-mesh-v0.11.1` (decision D8). Web
portal changes are listed with the firmware they shipped alongside.

Before core v1, a release can break compatibility with earlier builds when the owner approves
it (D42). Releases that need both boards updated together are marked **Breaking**.

> [!NOTE]
> Detailed hardware test logs for every entry up to November 7, 2026 (image hashes, timings,
> commands run and what was not tested) are kept in Git history:
> `git show a3c8a16:docs/overview/changelog.md`. New entries record a short summary here and
> put detailed evidence in the pull request.

## How to add an entry

Add a section at the top with the version and date, then three short parts: what changed,
what was verified on hardware, and what was not. Link the decision (`Dnn`) when there is one.

---

## v0.20.0 — January 1, 2027

**Update every radio together.** Older radios can't find a repeater on `v0.20.0` with Discover. Everything else still
works between them, and settings are kept.

- **Added:** a repeater says what it is when it is found (D92). The apps list it under **Repeaters** in Nodes, and never
  offer to message it or share a location with it.
- **Added:** **Device → Test a connection** holds one test and the field test. It also opens from a radio's card in Nodes.
  Checking a repeater is no longer on the page that sets one up.
- **Changed:** the Device tab has the same four groups in every app, and the apps say "radio" for the hardware (D93).
  Nothing was removed. [Where things live in the apps](../contributing/app-layout.md)
- **Added:** the RAK4631 reports its battery voltage. It can't report a percentage, or whether it is charging.
  [Battery and solar](../guides/repeater.md#battery-and-solar)
- **Fixed:** a T-Beam, Heltec V3, Heltec V4 or Wireless Stick V3 whose radio chip answered late once could not set it up
  again, so it stayed silent until it was restarted. The repair every 30 seconds now works there too.
- **Fixed:** a T-Beam whose radio chip lost its settings went deaf and still said it was receiving. It now checks every
  second and repairs itself, and resets the chip after a minute without hearing anything, as the
  SX1262 boards do.
- **Added:** the screen's Debug page counts radio chip failures, so the next one leaves a trace.
- **Verified** on a computer only: host tests, the T-Beam repair against a simulated chip, and both apps with the
  simulated radio. It is on no radio yet. The RAK4631's reading hasn't been compared with a meter. Whether either
  radio chip gap caused the silent T-Beam the owner reported is not known.

---

## v0.19.0 — January 1, 2027

- **Added:** updating a radio without a cable, in the web, desktop and phone apps (D91). Open **Device → Update without a
  cable**, hold the radio's button, and the app sends the new firmware over the connection it already has. Settings,
  keys and messages stay. [Update without a cable](../guides/flashing-firmware.md#update-without-a-cable)
- **Each radio needs the cable once more,** to get this version. After that it doesn't.
- An update that is cut off carries on where it was. The radio refuses firmware for another board, older firmware and
  damaged files.
- On the Heltec boards and the T-Beam, new firmware that doesn't start is dropped, and the radio goes back to what it had.
- **Allow without the button** is for a radio you can't reach, such as a repeater on a roof. It is off until you turn it on.
- Works with `v0.18.0` on the air, and the saved settings are the same.
- **Tested on a Heltec V4,** with this project's own sending code over USB: a whole update, one cut off at 40% that
  carried on, firmware for another board, and firmware made to crash, after which the radio went back by itself. Its
  settings were the same afterwards.
- **Updated over Bluetooth:** the same Heltec V4, from the iPhone app with the firmware on the website. The radio kept the
  new copy. How long it took was not measured, so the time in the guide is an estimate.
- **Not tested:** a dropped Bluetooth connection on a real radio, the web app over Bluetooth, and the other five boards. The T1000-E and the RAK4631 replace their firmware in a different way,
  which has only run in tests on a computer.

## v0.18.0 — December 31, 2026

- **Added:** repeater mode, in the web, desktop and phone apps (D90). **Device → Use as a repeater** turns a radio into one
  you can leave somewhere high. Name it, press one button, and it takes care of its own settings. Your earlier settings
  come back when you turn it off. [Set up a repeater](../guides/repeater.md)
- **Added:** **Check** asks a repeater nearby for its battery, how long it has been running, and how much it has passed on.
  Both radios need this version.
- **Added:** a repeater's screen says **REPEATER** and counts the packets it passed on.
- **Fixed:** a radio whose radio chip stopped working stayed silent until someone restarted it. Now every radio tries
  again every 30 seconds, and a repeater restarts itself after 10 minutes. The Heltec boards and the T-Beam also restart if their
  program freezes.
- Works with `v0.17.0` on the air. Installing an older version after this one loses access to the saved settings.
- **Tested on a desk** with a Heltec V3 as the repeater between a V4 and a T-Beam that ignored each other. Every direct,
  private and Public message arrived once, both ways, and the route shown named the V3. **Check** worked from both. This
  is also the first relay test since `v0.14.0`, and the first real one for learned routes.
- **Not tested:** any distance, a repeater for a team, solar, the new screens with a real radio, the T1000-E and the
  RAK4631. During the tests the USB link of the V4 and of the T-Beam stopped until they were plugged in again. The
  cause isn't known. The V4 itself kept working.

## v0.17.0 — December 31, 2026

- **Changed:** messages can pass through more radios on the way: up to 5 on Long range and 7 on Fast, instead of 3 (D89).
  There is nothing to set.
- **Changed:** on Long range a radio waits a little longer before it sends an unanswered message again, so that an answer
  from 5 radios away gets back in time.
- **Changed:** the route of a private message can show all 7 radios. **Update every radio before you use it.** `v0.16.0`
  drops the new answers, so with it on, messages through such a radio are not confirmed.
- **Tested in simulation only.** This version has not been on a radio yet, and more than one radio in between has never
  been tried for real.
- **Added:** a getting started walkthrough in the web, desktop and phone apps (D88). It is offered once, the first time
  the app opens. Four short steps lead to a first message, with a radio or in the demo. **Skip** ends it for good, and
  **Device → This app → Getting started** brings it back.
- **Changed:** the phone app no longer asks to send notifications on its first screen. It asks once a radio is set up,
  or after your first message.
- **Tested on a computer:** the web walkthrough in Chrome with the simulated radio, and the phone's in automated
  tests and the iOS simulator. **Not tested:** a real radio, a real phone, Android, or the desktop app itself.
- **Updated:** the [comparison](comparison.md), [features](features.md) and guides now cover reactions, learned
  routes, seeing the route and offline maps, with what has and hasn't been tried on real radios. The farthest answer
  so far is 1,521 m.
- **Fixed:** a firmware test that no longer compiled. It had stopped `v0.16.0` from reaching the website and installer.
- **Added:** download a map area and use it without internet, in the web, desktop and phone apps (D87). **Map
  layers**, **Download this area**. Streets work worldwide, topo and satellite in the United States. You see the size
  first, and can pause it, rename it and delete it.
- **Added:** a browser that has opened the web app once can open it again without internet.
- **Erase everything** also deletes downloaded maps. They are not encrypted.
- The maps and the walkthrough need no new firmware.
- **Tested on a computer:** real downloads in Chrome and in the iOS simulator, then used with the internet cut off and
  the app opened again. **Not tested:** a real phone, Android, Safari, Firefox, the desktop app itself, or in the
  field.

## v0.16.0 — December 31, 2026

- **Added:** see the route a private message took, such as **You → Relay Ridge → Alpha 1** (D86). Turn it on under **Device**,
  **Private messages**, or from a message you sent. It is off at first, because in Open mode it tells people nearby a little more:
  that a radio they know passed on a private message, though never whose.
- **Update every radio before you turn it on.** Radios on `v0.15.0` or earlier drop messages that ask for their route.
  With it off, `v0.15.0` and `v0.16.0` work together.
- **Tested mostly in simulation.** Every route shown was one the radios could have taken. In a network of 40 made-up
  radios, about one message in six arrived without its route. Between two real radios on a desk, messages followed a
  learned route straight there in both directions, and answers brought it back. Neither has been tried through a real
  relay.
- **Not included:** Public, private channels and a first message to someone new have no route to show.

## v0.15.0 — December 31, 2026

- **Breaking:** private messages between two people now learn the best route (D85). The first one is passed on by every
  radio in reach, as before, and finds the way. The next ones are passed on only by the radios along that way. If one
  stops answering, the message goes out through everyone again. **Update every radio together**, because radios on
  `v0.14.0` or earlier can't hear these messages. Nothing has to be set up again.
- **Added:** tap a sent private message to see whether it followed a learned route, and through how many radios.
- **Tested in simulation only.** With 40 made-up radios on Fast, more messages arrived (619 of 640 instead of 591), in
  about half the time, with 60% less time on air. On Long range the gain was small. No learned route has been tried
  between real radios.
- **Not included:** Public, private channels and a first message to someone new still go through every radio.
- **Added:** reactions (D84). Answer a message with 👍 👎 ❤️ 😂 ‼️ or ❓ in the web, desktop and phone apps. On private
  channels and in direct messages they are encrypted like the message. They need no new firmware, but everyone needs
  an updated app: an older one lists a reaction as a message it can't read. Tested on a computer only, not between
  real radios.
- **Added:** a [comparison](comparison.md) with Meshtastic and MeshCore, here and at <https://reapermesh.com/compare/>, that
  shows what each one has and doesn't have.
- **Added:** guides for [private direct messages](../guides/direct-messages.md), [teams](../guides/teams.md),
  [sharing your location](../guides/sharing-location.md), [the map](../guides/map.md), [range](../guides/range.md) and
  [troubleshooting](../guides/troubleshooting.md), a list of every [feature](features.md), and
  [common questions](faq.md).
- **Changed:** the phone pictures show the current app, with made-up people and places.
- **Fixed:** the docs and website say that the App Store version is older than the firmware, that the desktop app has no
  download yet, and that the phone app's code is not public.

## v0.14.0 — December 30, 2026

- **Breaking:** the radio format is now version 3 (D77). **Update every radio, and the apps first.** Radios on earlier
  firmware can't hear updated ones. Open mode is kept, but a team has to be added to each radio again.
- **Added:** strangers can no longer see who writes on your private channels, which channel it is, or who your direct
  messages are between, once you have each other's keys. In a team, other members can't either.
  Outsiders can't tell one team from another. Acknowledgments of private messages can't be forged.
- **Added:** messages on private channels are signed (D79). They show **Signed**, **Signed, verified** or a warning when
  someone else may have written them. You can sign what you send on Public too, which is off by default (D80).
- **Added:** a radio's ID is a random number (D78). **New ID** gives it another, and **Erase this radio** empties it. A
  radio that was already set up keeps its old ID until you ask for a new one.
- **Added:** choose how exact an announced position is: exact, about 100 m or about 1 km (D83). Turning it off now also
  erases the place from the radio.
- **Added:** the phone app has the switch, warning and labels for Meshtastic and MeshCore on Public.
- **Changed:** every channel but Public needs a key (D81). **Send unencrypted** is gone. The longest text is 907 bytes
  on a private channel and 958 in a direct message.
- **Changed:** in Open mode, a radio answers range tests from strangers only while **Reply to discovery** is on.
- **Changed:** with an app PIN, the web portal also encrypts the map, tracks, field tests and heard places (D82).
- **Changed:** after a radio restarts, it can't recognize private messages until an app has connected to it.
- **Verified** on the Heltec V4 and the T-Beam (December 30): both kept their settings and IDs through the update, and
  direct messages went both ways between the portal and the iPhone app.
- **Not verified:** a hidden header confirmed on air, private channels and teams on real radios, and the other four
  boards, which only build. The rest was tested on a computer. The format has had no independent security review.
- **Added:** Public can send and receive on Meshtastic's and MeshCore's default public channels, on the Heltec
  V4 (D75). It is off by default. Turning it on warns that you may miss messages. Settings record 10.
  See the [guide](../guides/meshtastic-and-meshcore.md).
- **Changed:** Long range frames start with a longer preamble on every board, so a full frame takes 968 ms instead
  of 903.
- **Verified:** on the Heltec V4 (December 30), side by side at low power. With Meshtastic 2.8.4 on the T-Beam, 19
  of 20 messages arrived at the V4 and 20 of 20 at the T-Beam. With MeshCore it was 20 of 20 both ways.
  With the switch on, the V4's radio missed about 5 of 100 Reaper messages from the T-Beam. With it off it missed
  none.
- **Fixed:** a board took in at most 8 Reaper messages every 2 minutes and dropped the rest without a sign, on every
  board. It now frees a message's place as soon as the message is in the inbox, and remembers only its ID to
  recognize repeats. One sender, or long messages that never finish, can no longer shut everyone else out, and
  a radio with no room for a message still relays it. Firmware only, with no change to the radio format or the apps.
  **Verified** between the Heltec V4 and the T-Beam on Long range at low power (December 30): 30 of 30 Public
  messages arrived each way, sent about every 3 seconds, and 10 short and 3 long direct messages were acknowledged.
  **Not verified** on the other four boards, which only build, or with one sender filling the places on real radios,
  which is tested on a computer.
- **Fixed:** someone without a team's keys could record its messages and send them again up to two days later. Radios
  took them in, answered and relayed them. They now refuse a repeated frame, and on a team an older message.
- **Fixed:** in Open mode, one forged beacon could hide a radio's real ones until it restarted. The latest one
  heard now counts. Both fixes are firmware only and tested in simulation, not on radios.
- **Not verified:** range with the switch on, and busy networks.
- **Added:** share your location with chosen people and private channels only (D76), in **Device → Share my location**.
  It goes out encrypted, exact or rounded to about 100 m or 1 km, for 1 hour, 8 hours or until you stop. Stopping
  takes you off their maps. Starting turns off the position your radio announces openly. No firmware change.
  Tested in simulation, not on radios.
- **Fixed:** the warning under **Position** said anyone in range can see it, even on a team, where only the team can.
- **Added:** direct messages are private (D73). Only you and the other person's app can read them, and their app shows
  that they came from you. Your app makes a key for each radio and swaps it on the first message. If theirs hasn't
  arrived, your message waits and is never sent open. If someone uses a new key as them, you are told, and your
  messages keep going to the key you know. **Device → Private messages** has a code to check each other in person, and
  copies your key to your second device.
- **Changed:** a direct message shows **Reached their radio** first, then **Delivered** once their app has opened it.
- **Changed:** a direct message that isn't private is never shown. That includes direct messages from before this
  change. They stay saved. No firmware or protocol change.
- **Removed:** support for older encrypted data (D74). A key for Public is no longer used, so encrypted messages
  saved on Public can't be read. The key password from before the app PIN no longer works. Private channels and
  their keys are not affected.
- **Added:** a **+** at the top of Comms, with **Create a channel** and **Join with a code** (D72). A new channel shows
  its QR code first, then opens its conversation. A joined one opens its conversation.
- **Changed:** Public is always open and can't be encrypted (D72). Nobody can create, scan or share a key for it.
- **Removed:** renaming a channel. A channel keeps the name it was created with. None of these three change the
  firmware or the protocol. Not tested on hardware.
- **Changed:** apps ask before the first unencrypted message on a channel they have no key for, unless you created or
  joined it without one (D71). Before, a private channel whose key had been erased looked like an open one.
- **Fixed:** location sharing that is turned off in another app stays off. The portal used to turn it back on within
  seconds. It now stops following that board and says so.
- **Fixed:** creating a key no longer hides messages you had already read. Later unencrypted messages are still hidden,
  with **Show** to open one, since it may be a call for help.
- **Fixed:** one missed reply no longer stops the inbox or the Nodes list until the next connection. Both try again
  every 5 seconds, and Comms says when messages were missed.
- **Fixed:** the field test keeps your place while you stand still.
- **Added:** each conversation, and each place you can share a map item to, says who can read it. Comms also says when
  someone uses a different key, and has buttons to scan a code, choose a network or finish setting up.
- **Added:** **Send again** and **Copy** on a sent message. Codes can be pasted with the message around them.
- None of these change the firmware or the protocol. Not tested on hardware.
- **Fixed:** scanning the right code now fixes a channel whose key in this app doesn't match everyone else's (D70).
  The app asks first, then sends with the code's key and keeps the old one for reading. **Create a key** no longer
  appears on a private channel that other people already encrypt. No firmware or protocol change. Not tested on hardware.
- **Removed:** **Require encryption** and **Remove key** on a channel (D69). A channel with a key is now always
  encrypted, and unencrypted messages on it are always rejected. No firmware or protocol change. Not tested on hardware.
- **Removed:** **Rotate key** on a channel (D68). It changed the key only in the app where it was
  pressed, so everyone else lost the channel until they scanned a new code. To shut someone out, create a
  new channel. Channels whose key was already replaced keep working and their history stays readable.
  Team networks still rotate their own keys. No firmware or protocol change.
- **Changed:** High power on the Heltec V4 is about +28.7 dBm at the antenna by Heltec's measurements, up from about +22
  (D67). The old cap assumed the amplifier would be overdriven, which its schematic shows is wrong. Medium rises too.
- **Fixed:** SX1262 boards (both V3s, the V4 and the RAK4631) set the chip's receive-sensitivity patch, check that
  their radio settings reached the chip, and set the receiver up again after a minute of silence, in case its gain is
  stuck. Firmware `v0.13.1` works with `v0.13.0` boards. Installed on the owner's V4 on December 29: its settings were
  kept and the radio started with every setting read back. On an owner-reported drive the same day, with an external
  antenna on the truck and the T-Beam at eye level with a small antenna, the farthest answer was 1,184 m, against 393
  m on the last walk. Near the same spots the V4 was heard about 14 dB stronger; the firmware should give about 6.5 dB
  of that and the truck antenna and T-Beam placement the rest, which one drive cannot separate.
- **Fixed:** a field test with a board on Boost counted that board's silence as lost tests. On Long range
  such a board may answer only about every 35 seconds, and one missed answer showed as about seven
  losses in a row. The test now keeps that pause after a loss too, and says to turn Boost off. No
  firmware or protocol change. Not verified over the air.

## v0.13.0 — December 29, 2026

- **Breaking:** Long range is the default radio setting, in firmware `v0.13.0` (D66). Boards move to it
  once when they are updated and keep their other settings. A board on earlier firmware cannot hear one
  on Long range, so update every board in a group, and update the apps first. **Device → General →
  Radio → Range** switches between Long range and Fast. New boards start on High power, and the airtime
  limit is 10% instead of 1%, except with Boost.
- **Added:** **Device → Field test** sends a small test to one board again and again while you move. It
  shows how many were answered, the farthest answer and the signal both ways, marks each on the map and
  saves a CSV. The other board needs nobody at it. Both boards need `v0.13.0`.
- **Fixed:** receiver settings that cost range: a T-Beam radio setting for 500 kHz, the Heltec V4's
  amplifier module held in transmit while receiving, and the more sensitive receive setting on the
  SX1262 and LR1110 boards. Radios also listen before they send. Verified on a Heltec V4 and a T-Beam
  V1.2: the update kept their settings, moved them to Long range and their radios started. **Not tested
  over the air yet:** range on either setting, and the field test between real boards. The other four
  boards are built but `v0.13.0` has not been run on them.
- **Removed:** the Signals tab and the ESP32 scanner add-on behind it, with its firmware, protocol and
  WiGLE lookups (D65). Reaper Mesh is an off-grid messaging system, and scanning for nearby devices
  is not part of that. It was never in a numbered release. The code is kept on the
  `feat/signals-addon` branch. The code that frames USB messages is back to its form from before the
  add-on; the bytes are the same, so boards need no update. Anything the tab saved stays in that
  browser, unused, until local data is erased in **This app**. Not verified on a real board.
- **Added:** reloading the web app keeps your place: the tab, the Device page or channel, and the open
  conversation. So does closing and reopening the desktop app, or going to its installer and back.
  Pages that show a QR code with a key come back as the page before them. No firmware or protocol
  change. Verified in a browser and in a macOS build of the desktop app, with the simulated device.
- **Added:** the web app, installer and desktop app say which version they are. The connect screen,
  **Device → This app** (under About) and the installer's footer show the version, the commit it was
  built from and that commit's date. The commit is there because the website updates with every merge
  while the version changes only with a release. The desktop app's About window shows the version too.
  No firmware or protocol change. Verified in a browser against the simulated device, and in a macOS
  build of the desktop app.
- **Fixed:** the desktop app asks before you close it, quit, reload or open another page while the
  installer is writing firmware. The installer's own warning relies on the browser, and the desktop
  app's web view does not show it. Quitting from the Dock or shutting down is not caught. Verified in
  a macOS build with the write simulated. Not verified: during a real install, or on Windows and
  Linux.
- **Fixed:** 38 problems in the web portal, installer and website, found by three simulated testers.
  No firmware or protocol change. The ones that could lose or expose something:
  - Saving a 65th channel key made every saved key unreadable after a reload. The limit is now 512,
    and past it the oldest replaced key goes, never one in use.
  - Brevity phrases, shared map items and a new encrypted channel whose key could not be made could
    still send unencrypted text. All sending now goes through one check, and sending unencrypted on
    such a channel is a deliberate choice on its page.
  - A wipe interrupted by closing or reloading the page left data behind. It now finishes on the
    next load. The PIN is also asked for when the portal is opened without a device.
  - After an unplug, the portal could silently join a different board of the same type. It now checks
    who answered and leaves the wrong one.
  - A background tab dropped its link and missed messages, busy channels pushed out unread direct
    messages (received history is now 192 messages), and full read and deletion records blocked
    further reads and deletions.
  - The installer let the page be closed while it was writing, and could wait forever on a stalled
    download.

  The rest covers Send on phones, message order, tracks while parked or with storage full, stale
  positions, the setup card, late save results, damaged saved data and wording. Verified by host
  tests and in Chromium against simulated boards and a stand-in installer port, repeating the
  testers' own steps. Not verified: any real board, Bluetooth, the desktop app, a real USB GPS,
  Safari, or a phone's own browser.
- **Added:** the Heltec WiFi LoRa 32 V4, `heltec-v4`, listed as supported by owner decision, with firmware
  `heltec-v4-reaper-mesh-v0.12.0` (D64). It reuses the V3's board code and adds three things only its
  build turns on: the agent link over the ESP32-S3's native USB (the V4 has no serial bridge), a
  radio bus that powers the front-end amplifier, and a cap of +9 dBm on the SX1262, about +20 to
  +22 dBm at the antenna port by Heltec's figures, so high power does not overdrive the amplifier.
  The installer and updater know its 16 MB flash. Its radio gate is open: the
  owner confirmed the unit's 915 MHz model and antenna. No protocol or storage
  change; other boards build as before. Verified: it builds, the V3 and T-Beam still build, and
  host tests cover the updater's 16 MB checks; the owner's unit was identified read-only over USB,
  installed with the updater, passed its radio start-up probe, ran receive mode and kept its settings
  across a restart. Its USB link hung twice during repeated reconnects; the cause is not known. Not
  verified: the browser installer and a portal session on a V4, the screen and battery, Bluetooth, and
  any transmission or output power.
- **Fixed:** following this browser's location is chosen for each board. **Position → This
  browser** was one setting for the whole browser, so after choosing it on one board, connecting any
  other board wrote this browser's location to that board and turned its position sharing on,
  without anyone choosing that for it. The choice is now kept in this browser per board, and starts
  only when that board confirms the save. A browser that chose **This browser** before this change
  follows no board until it is chosen again on the board that should follow. No firmware or protocol
  change. Verified by host tests and in a browser against the simulated device, with a stand-in
  location: a board that was never chosen is not written to, with the old setting still stored; the
  chosen board follows again after a reload; saving a fixed point stops it. Not verified: on a real
  board or with two real boards, with a real browser location or USB GPS, over Bluetooth, or in the
  desktop app.
- **Changed:** the portal's device settings are on one page (D63). **Device → General** now holds
  every setting stored on the board in five sections: Identity, Radio, Position, Discovery, and
  Screen and light. The separate Radio, Position, Discovery and Screen pages are gone. General has
  one **Save**, which writes every section together, so a new board can be set to US and Mesh in one
  save. A bar shows what is not saved yet and what the last save did, and unsaved changes are kept
  when you leave the page. The Device list is grouped into On the device, This app and Tools, and a
  **Finish setting up** card lists a new board's steps. No firmware or protocol change. Verified in
  a browser against the simulated device: a new-board setup in one save, a save of each section
  read back from the device, a bad coordinate, Discard, a lost reply, and leaving the page with
  changes waiting. Not verified: on a real board, over Bluetooth, or in the desktop app.
- **Added:** the RAKwireless WisBlock RAK4631 (nRF52840 with an SX1262) as an experimental board,
  `rak4631-reaper-mesh-v…` (D62). It is built with Zephyr and reuses the T1000-E's adapters, and the
  browser installer installs it through its own bootloader's serial DFU, like the T1000-E. The
  T1000-E's build and install scripts now take a board: `tools/build-zephyr.sh`,
  `tools/nrf-package.py` and `tools/hardware-nrf-install.ts`. Verified on the owner's unit with the
  installer's DFU code run from a script: a first install over Meshtastic 2.5.8 and an update, the
  identity request, the SX1262 probe, US receive mode (one valid frame received) and settings kept
  across the update. Not verified: the installer page itself, transmitting, links with other boards,
  Bluetooth and the LED. Its battery is not measured yet.
- **Fixed:** the browser installer could not install on the T-Beam. It read the ESP32's three
  security eFuses at the same time, and esptool-js sends commands on one port writer without a
  lock, so every T-Beam install stopped with "WritableStream is locked" right after finding the
  chip. The reads now run one at a time. Verified on a second T-Beam that ran Meshtastic: the
  installer's checks and write, run through esptool-js from a script, installed the published
  `v0.12.0` and the board answered with that version over USB. Not verified: the installer page
  itself in Chrome on an ESP32 board.
- **Added:** the mobile app's November map and notification features in the web portal and desktop
  app (D59): follow mode with a heading, speed and elevation readout, bearings in mils, true or
  magnetic heading, keeping the screen on, node trails, track recording with GPX export, Alpha 1
  walking in the demo, and message notifications. For a laptop in a vehicle, a USB GPS receiver
  (NMEA) can be the location source, and the desktop app keeps the computer awake.
- **Verified:** host tests for declination against NOAA's WMM2025 test values, NMEA parsing, trails,
  the track store and notification wording; the desktop app builds. **Not verified:** any of it in
  a browser or the desktop app, a real USB GPS receiver, notifications and keeping awake on Windows
  and Linux. No firmware change.

## v0.12.0 — November 18, 2026

- **Added:** a desktop app for macOS, Windows and Linux (D58), built with Tauri 2 in
  `agents/desktop/`. It shows the web portal and the firmware installer unchanged and gives them USB
  through a Rust serial bridge behind a Web Serial shim. Bluetooth is not in it yet. See
  [Desktop app](../guides/desktop-app.md).
- **Added:** tag-driven releases. `tools/release-version.ts` sets one version across the firmware,
  desktop app and package; pushing a `v` tag runs `.github/workflows/release.yml`, which builds
  everything and publishes the installers, one firmware zip per board and `SHA256SUMS` to GitHub
  Releases. The website has a [download page](https://reapermesh.com/download/) that links to the
  newest release. See [Releases](../contributing/releases.md).
- **Verified:** the macOS app on the owner's Mac lists the USB ports, connects the portal to the
  T1000-E and opens the installer. **Not verified:** installing firmware from the app, the Windows
  and Linux builds, and the release workflow, which has not run yet.
- **Changed (docs and website):** boards are listed from one place. `agents/boards.json` drives
  the website's board cards and supported-boards list and the installer's board menu. Each board
  has a page in [`docs/boards/`](../boards/README.md) from a shared template; the hardware guide
  keeps only what every board shares; transmit power is listed per radio chip; Status has a row per
  board. [Adding a board](../contributing/adding-a-board.md) lists everything a new board touches,
  and `tests/simulator/boards.test.ts` fails when one is missed. The website and support page now
  list the T1000-E, marked experimental.
- **Breaking (firmware, owner-approved under D42):** every board now names nodes `node-` and 16
  hex digits. Earlier firmware named any 48-bit node ID `heltec-` and 12 hex digits whatever the
  board, a leftover from when the Heltec was the only board, and the Heltec named itself that way
  too. After reflashing, the Heltec reports `node-0000…` like the T-Beam and T1000-E, so a browser
  treats it as a new radio: its earlier local history, discovered nodes and team-radio record stay
  under the old ID, and it has to be added to the team again. A `heltec-` destination is still
  accepted. The mobile app's handling of the new form is not checked here.
- **Fixed (portal):** a sender not yet discovered showed as `heltec-…` or "Node heltec-…". The
  portal now shows `Node` and the last four hex digits for both forms.
- **Added:** a Seeed SenseCAP T1000-E target, `t1000-e`, built with Zephyr (D57). It shares the
  portable components and mesh service with the ESP32 boards and adds an LR1110 radio driver over
  Semtech's pinned LR11xx driver, a PSA Crypto backend, and T1000-E USB, storage, Bluetooth, button,
  LED and battery adapters. `tools/bootstrap-zephyr.sh` pins Zephyr v4.5.0 and SDK 1.0.1;
  `tools/build-t1000e.sh` builds the image. The browser installer installs it through the board's
  bootloader over Web Serial (serial DFU), from Reaper or Meshtastic alike. No protocol or storage
  format change.
- **Verified:** on the owner's T1000-E, a first install over Meshtastic and an update over Reaper
  with the installer's DFU code, an update from the installer page in the owner's browser
  (owner-reported), USB sessions, the LR1110 probe, US receive mode, and settings kept
  across an update and a restart. Host tests for the LR1110 driver and the DFU protocol pass.
- **Fixed:** pairing a phone halted the T1000-E until it was reset. LE Secure Connections pairing
  runs P-256 and AES-CMAC on Zephyr's Bluetooth work queues, whose default stacks (1,200 and 1,400
  bytes) overflowed. They are now 6 KB each, and any fatal error restarts the board instead of
  halting it. With the larger stacks a phone paired and the app connected (owner-reported).
- **Fixed:** the T1000-E could stop answering over USB while a phone was connected, until the
  Bluetooth link dropped. Its main loop sent notifications, and Zephyr waits forever for a buffer
  there. Notifications now go out from the system work queue, where Zephyr never waits, as the ESP
  boards' NimBLE link never blocks. The board also restarts if its main loop stalls for 30 seconds.
  The stall was seen once and not reproduced. With the change, the phone app connected and sent
  messages through the T1000-E (owner-reported).
- **Not verified:** the installer page's first install over other firmware, transmitting, radio
  links with the other boards, the LED, button and battery
  voltage. Not built in CI yet.
- **Added:** the website at <https://reapermesh.com/>, published from `main` (D54). The root is
  a landing page for the project: features, screenshots, how it works, supported boards and
  where the mobile app will be available. The web portal moves to `/web/` and the installer stays
  at `/flash/`, and the site gains the pages the App Store and Google Play listings need: the
  mobile app (`/app/`), support (`/support/`) and a privacy policy (`/privacy/`) that also covers
  the website. These pages come from `agents/site/` and share one header and footer. Old
  `justingreerbbi.github.io/reaper-mesh/` links redirect, but browser storage stays with that old
  origin; moving the portal from the root to `/web/` kept it on the same origin.
- **Verified:** live on November 8: HTTPS, redirects from `www`, plain `http` and the old address,
  every page, and the installer listing `v0.11.1` for all three boards from a clean CI build.
  Locally, every internal link resolves and the pages fit a 375-pixel phone screen.
- **Not verified:** installing from the live installer onto a board.
- **Changed:** the iOS app is live on the App Store, so the website's App Store buttons (home page
  and `/app/`) link to its listing, <https://apps.apple.com/us/app/reaper-mesh/id6832375918>.
  Google Play still says "Coming soon".
- **Added:** a desk relay test build (D56), `tools/hardware-relay-smoke.ts` (Open mode) and
  `tools/hardware-relay-team-smoke.ts` (Team mode, a relay-key-only relay, key rotation), which
  test three boards on one desk by making the two ends ignore frames heard straight from their
  sender.
- **Fixed:** 1,024-byte messages never crossed a relay. The origin sent each fragment as soon as
  the last finished, so a relay, which can't listen while it forwards, missed every other
  fragment, the same way every round. Origins now wait after each fragment (about 0.5 s for a full
  one) so relays can forward it. A new host test models real airtime, half-duplex radios and
  collisions; it fails without the fix.
- **Verified:** on a desk in Open mode, with the WiFi LoRa 32 V3 relaying between a T-Beam V1.2
  and a Wireless Stick V3, three runs: nothing passes with relaying off; one-frame and 1,024-byte
  direct messages are acknowledged both ways and broadcasts arrive once both ways through the
  relay. Two-board 1,024-byte delivery (V3 and Stick each with the T-Beam) and the channel test
  still pass. In Team mode, the same messages cross both ways with the relay as a full member and
  with the relay holding only the relay key; the relay-key-only relay can't read the broadcasts
  it forwards. Key rotation crosses the relay: the far end follows an epoch proof it hears only
  through the relay, and after the relay's radio is off across two more rotations, the next proof
  brings the relay and the far end up to date. More than one relay and separated boards are not
  tested.
- **Changed:** the firmware installer picks the board from a dropdown, and **Download firmware
  instead** saves the chosen build as a zip with the images, an esptool command, hashes and
  license notices. The README's install button no longer names specific boards.
- **Added:** the Heltec Wireless Stick V3 as a supported board (D55), with its own
  `heltec-stick-v3` build, updater support, a CI build, and a choice in the browser installer. It
  reuses the WiFi LoRa 32 V3's board code, and its 0.49-inch 64 × 32 screen gets a compact version
  of each page. Each unit's radio gate opens only once the owner confirms its band and antenna.
  The target was first added as the screenless Wireless Stick Lite V3; the owner's board turned out
  to be the Wireless Stick V3, so it was renamed.
- **Verified:** installed with the updater on the owner's US/915 unit (antenna confirmed). With a
  T-Beam V1.2 over the air: 1,024-byte direct messages both ways with destination
  acknowledgment; Public and joined-channel broadcasts; joining by invite into different slots;
  encrypted messages both ways; channels surviving a reset; a removed channel going silent; and
  discovery both ways, with a board that has replies off staying silent. Over USB: its SX1262
  probe passes and settings save and read back.
  The owner confirmed the compact screen shows content, which confirms its I2C pins match the WiFi
  LoRa 32 V3's.
- **Not verified:** Bluetooth pairing; the LED, battery voltage and buttons.
- **Added:** the web portal and a browser firmware installer are published on GitHub Pages from
  every push to `main` (D54): <https://justingreerbbi.github.io/reaper-mesh/> and
  <https://justingreerbbi.github.io/reaper-mesh/flash/>. The installer serves the firmware CI
  built from that commit, checks it the same way as the USB updater, and keeps settings,
  pairings and keys. The portal links to it from **Device → Install or update firmware**.
- **Verified:** host tests for the installer's checks; both pages built and served under
  `/reaper-mesh/` locally, with every published image matching its hash.
- **Not verified:** installing through the browser on a real board, and the first deploy to
  GitHub Pages.

## v0.11.1 — November 7, 2026

- **Changed:** the status LED is now off by default, including its startup flash. Turn it on
  with **Status light** in the portal.
- **Portal:** scanning a later team code for the team you already have now keeps your radios
  and moves to the newer keys, instead of offering to replace the team.
- **Fixed:** a signed/unsigned comparison in the rotation code that broke the GCC build of the
  firmware unit tests.
- **Verified:** on both boards over USB, the setting reads off after install and saved on and off
  values survive a restart. 1,024-byte messages cross both ways with acknowledgment.

## v0.11.0 — November 7, 2026 · D53

- **Added:** a status LED that pulses on radio activity and blinks slowly while messages wait,
  with an on/off setting in the portal (`ledEnabled`, feature bit 17, storage record 8).
- **Verified:** the owner saw the LED on both boards. The portal toggle has only been clicked
  against the simulated device.

## v0.10.0 — November 5, 2026 · D52 · Breaking

- **Added:** automatic team key rotation with epoch proofs. The portal shows the keys' age,
  sets the interval from 6 hours to 7 days, and has **Rotate now**. Team codes become
  `RMTEAM2`.
- **Fixed:** serial input during a flash write could overflow and end the session (9 of 22
  stress runs on the Heltec). The same sequence then passed 20 of 20 on the Heltec and 12 of 12
  on the T-Beam.
- **Verified:** on two boards with a test tool and through the portal: radios follow a rotation,
  messages cross it, wrong proofs are refused and a radio that was away catches up.
- **Also tested:** interrupted encrypted uploads on two boards over radio. A message is never
  resent or duplicated, a partial upload is never delivered and no plaintext reaches USB.
- **Not verified:** the interval actually elapsing on hardware (only **Rotate now**), relay in
  this format, and a power cut during a key change.

## v0.9.0 — November 4, 2026 · D50 step 1 complete

- **Added:** firmware carries any 1–1,024-byte payload without needing to understand it, so new
  message formats need no firmware update. An app can ask to be alerted when the inbox changes,
  which lets a phone wake up in the background.
- **Portal:** a **Radio network** page to create or join a team by QR code, add a radio as a
  member or relay, and choose Open mode (D51). The owner ran team setup on two boards over USB.

## v0.8.0 — November 4, 2026 · Breaking

- **Added:** team keys. A radio stores a relay key, takes its team key from the app into memory,
  and sends nothing until a network is chosen. Changing keys needs USB or the button-opened
  window.
- **Changed:** a new partition layout with two application slots (one reserved for signed
  updates) and a `reaper_keys` partition.

## v0.7.0 — November 4, 2026 · Breaking

- **Changed:** radio format version 2 replaces version 1 (D50). Frames are sealed and opened in
  one place, relays forward a frame's bytes without decoding them, and a saved boot counter
  replaces the boot nonce. Boards on earlier firmware cannot share traffic with it.

## v0.6.2 — November 4, 2026

- **Fixed:** Bluetooth output now reserves room for its replies before reading each request, so
  a congested link cannot drop a reply or reset the session.

## v0.6.1 — November 4, 2026

- **Added:** the Heltec shows a calibrated battery voltage and battery icon. It has no fuel
  gauge, so it shows voltage rather than an invented percentage.
- **Fixed:** Bluetooth flow control under congestion.

## v0.6.0 — November 4, 2026 · D47

- **Added:** the portal connects over Web Bluetooth, and can start pairing, show the passkey and
  pair a browser over USB (`pairingRequest`, `pairingStatus`).
- **Portal:** redesigned to follow the mobile app (D49): Comms, Map, Nodes and Device tabs,
  Night and Day themes, a connect screen, automatic reconnect and brevity phrases.

## v0.5.0 — November 4, 2026 · D47

- **Added:** a Bluetooth link for mobile apps. Holding the main button for 5 seconds opens
  pairing, the passkey shows on the screen, and only bonded, authenticated devices can reach
  the protocol. Up to four devices can pair.

## v0.4.0 — November 4, 2026 · D46

- **Changed:** transmit power is low, medium or high instead of a dBm number, with an optional
  boost on the T-Beam (storage record 7). Stored dBm values load as medium.
- **Portal:** map cleanup with a placement crosshair, rectangle drawing and full-screen mode.

## v0.3.0 — November 3, 2026 · D45 · Breaking

- **Changed:** channels are identified on air by a 32-bit channel ID instead of a slot number,
  so two boards can share a channel in different slots. Channels are shared with `RMCH1` QR
  invites. Encrypted messages move to the `RME2` envelope.
- **Portal:** remove a channel and reset Public; a more compact chat layout.

## v0.2.0 — November 3, 2026

- **Added:** screen timeout and wake-on-message settings, set from the portal (storage
  record 5), and the T-Beam's battery percent and plugged-in indicator.

## v0.1.0 — November 3, 2026 · D44

- **Added:** device screen pages (main, nodes, debug), button gestures and the T-Beam power-key
  shortcut. Adopted the `{board}-reaper-mesh-v{version}` image names.

## Prototype builds — November 1–2, 2026

Before version numbers, the boards ran numbered prototype images (`usb-prototype-0` to `-8` on
the Heltec, `tbeam-usb-prototype-1` to `-3` on the T-Beam). In two days they went from a first
USB-only flash to:

- USB handshake, atomic settings storage and query-only recovery.
- Message upload, the inbox, radio diagnostics and the first transmission (after an SPI DMA
  fix).
- **Direct delivery with acknowledgment between a Heltec V3 and a T-Beam V1.2.**
- Discovery, fixed positions and the OLED status screen.
- In the portal: the messaging and map workspace, message deletion and unread counts, shared
  map items, JSON plugins, agent-side channel encryption, the optional PIN and local wipe.
