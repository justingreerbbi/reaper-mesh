# Roadmap

Last updated: January 1, 2027. This is the list of what comes next, in order. Finished work
is removed from this page; see [Status](status.md) for what works today and the
[changelog](changelog.md) for when it shipped.

## Current focus: prove it in the field

Before adding features, Reaper Mesh has to prove its radio core works with more than two
boards and outside the lab. Results from these tests could still change the radio protocol,
which is cheaper to do now than after more features depend on it.

Until relay and range testing pass, new web portal features are paused, apart from ones the owner asks for, such as
reactions (D84), learned routes (D85, D86) and offline maps (D87). Other portal work is limited to bug fixes, testing
on real devices, and keeping the portal in step with the mobile app (D49), including team setup (D51), key rotation
controls (D52) and the field test (D66). Anything new follows
[Where things live in the apps](../contributing/app-layout.md) (D93).

## Next, in order

1. **Finish the three-node relay test with separated boards.** The desk runs pass in Open mode, in Team mode, with a
   relay-key-only relay and for key rotation through a relay. Do it with `v0.18.0` and a [repeater](../guides/repeater.md), and check that the second private
   message follows a [learned route](../reference/radio-protocol.md#learned-routes) (D85), and that the app shows the
   relay's name on it (D86).
2. **Outdoor range test**, on Fast and then Long range, with the field test in **Test a connection** (D66). The first
   walk, on Fast before the receiver fixes, stopped at 223 m. Long range with `v0.13.1` on the V4 has
   reached 1,521 m from a truck, with the T-Beam 25 feet up in a tree. Next is finding out why the V4 hears more noise in
   the truck than on foot.
3. **Power-loss, interrupted-flash and 24-hour soak tests,** with an [update without a cable](../guides/flashing-firmware.md#update-without-a-cable)
   over Bluetooth on each board (D91). The V4 has had one that wasn't interrupted. Try the T1000-E and the RAK4631 with a cable at hand.
4. **Rekey and relay status** (security step 2b), with portal controls. The protocol freeze
   depends on it. See the [rotation and rekey design](../contributing/rotation-design.md).
5. **Core v1 protocol review.** Use the test results to decide what to freeze: the content
   types carried in opaque payloads (Q5), fragment and message size (Q3), and which prototype
   compatibility layers to remove. With owner approval, reflash the boards, reset the fixtures
   to the new baseline and declare core v1 (D41, D42).
6. **Resume feature work** on top of core v1, in agents and plugins (below).

## Before the next app releases

- **iPhone:** send the current app to the App Store. The version there can't exchange direct messages with today's web
  app. Then remove the notes about it from the [phone app](../guides/phone-app.md) and [first
  message](../guides/first-message.md) guides, the README, [Features](features.md), [the comparison](comparison.md)
  and the website.
- **Desktop:** publish a release, then bring back the download buttons ([Releases](../contributing/releases.md)).

## When the Android app is approved

The iOS app is live on the App Store, and the website's App Store buttons link to its listing.
When Google Play approves the Android app, replace its "Coming soon" button on the website
(`agents/site/index.html` and `agents/site/app/index.html`) with a link to its listing.

## Planned after core v1

### Messaging and map portal (Phase 2.3)

- **Quiet reactions:** let a radio tell a reaction from a message, so one doesn't light it up or take a place in its
  inbox. Needs firmware (D84).
- Per-channel **auto-add** for shared map items, and an explicit channel choice when sharing
  (D43).
- One coherent pass over the map tools, which still feel unfinished end to end, including
  touch drawing.
- **More for offline maps:** hillshade, a map file you already have (such as MBTiles or PMTiles), and topo maps
  outside the United States, once there is a source that allows it (D87).
- Choosing between several connected boards (needs per-device journaling first).

### Security (D50 steps 3 to 7)

- Background delivery to the mobile app.
- Team identity that vouches for each person's private message key. Private direct messages are built (D73).
- Full team flows in the portal, including removing a member.
- Host key and release hardening: signed updates and encrypted flash, so a stolen radio gives up less.
- An independent security review, before anyone relies on the encryption (radio format 3 included, D77).

### Device (Phase 4)

- Check the Heltec's page gestures on hardware.
- Processor sleep modes that save real battery without missing radio traffic.
- Battery measurement accuracy checked against a meter.

### Platform

- **Code plugins** that run in sandboxed iframes, for integrations such as weather radar,
  ADS-B and APRS. These wait for an approved design of the plugin message API and permissions
  (D40).
- **GPS** on the T-Beam, when the owner reopens it. Fixed positions cover location until then.
- **Releases:** signed firmware, automatic rollback, a browser installer that also checks the
  installed version and exports settings first, and a published support policy.
- **More regions and boards:** EU support needs verified hardware, countries and settings
  before any transmission.
- **A slower range setting (possible, not decided):** SF12 at the same 500 kHz would hear signals about
  2.5 dB weaker than Long range, by calculation, for about 1.9 times the sending time: about 0.6 to 1.7
  seconds a frame instead of 0.3 to 0.9. It needs new firmware on every board and app updates. Decide after
  the outdoor range test with `v0.13.1` (D67).
- **Desktop app (D58):** Bluetooth (a native bridge, with a BlueZ pairing agent on Linux), code
  signing for macOS and Windows, and automatic updates. The first release will be its first
  installs on Windows and Linux.
- **T1000-E (D57):** radio links with the ESP32 boards, Bluetooth pairing, the LED, button and
  battery voltage on the owner's unit; then a CI build so the live installer serves it.
- **Heltec V4 (D64):** on the owner's unit, an install from the installer page, the screen pages, button
  gestures, LED and battery; the cause of its USB link hanging; radio links with boards
  other than the T-Beam, and a measurement of its output power.
- **Meshtastic and MeshCore on Public (D75):** boards other than the V4. Passing these messages on to other boards is
  an open question.
- **RAK4631 (D62):** an install from the installer page, radio links with the other boards,
  Bluetooth pairing and the LED on the owner's unit; battery voltage once its divider is checked
  against a meter.

## Phases

The owner set four product phases on November 1, 2026. Phase completion records a milestone;
it never waives a security, hardware or release gate.

| Phase | Outcome | What is left |
| --- | --- | --- |
| 1 — Working communications | Supported boards communicate reliably through the Reaper protocol | Relay, range, power-cut and field qualification (above) |
| 2 — Discovery and field portal | Know who has been heard, where they report being, and message them | GPS (deferred) and the portal work above, after qualification |
| 3 — Encrypted channels | Apps encrypt; boards route ciphertext without keys. D50 extends this to trusted devices | The remaining D50 steps and a security review |
| 4 — Device presentation and power | Useful on-device status | Sleep modes and hardware checks |

## Rules that apply to every phase

- **Build at the edges.** New features go in apps and plugins. A firmware or protocol change
  needs a stated reason why an app or plugin cannot do it (D41). Board-only features such as
  screen layout must not change the radio protocol.
- **Build each feature top to bottom:** contract and tests, firmware, shared agent core, then
  the interface. A feature is not done when only its interface or the simulator works.
- **Out of scope** without a new decision: broad telemetry, MQTT, cloud accounts, Wi-Fi
  networking, voice and remote administration.
- **Privacy defaults off.** Beacons, discovery replies and location sharing start off, and GPS
  hardware alone never authorizes broadcasting a position.
- **Battery levels come from real measurements.** Never invent a percentage on hardware that
  cannot measure one.
