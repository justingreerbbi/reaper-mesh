# Roadmap

Last updated: November 8, 2026. This is the list of what comes next, in order. Finished work
is removed from this page; see [Status](status.md) for what works today and the
[changelog](changelog.md) for when it shipped.

## Current focus: prove it in the field

Before adding features, Reaper Mesh has to prove its radio core works with more than two
boards and outside the lab. Results from these tests could still change the radio protocol,
which is cheaper to do now than after more features depend on it.

Until relay and range testing pass, new web portal features are paused. Portal work is limited
to bug fixes, testing on real devices, and keeping the portal in step with the mobile app
(D49), including team setup (D51) and key rotation controls (D52). The signals add-on (D60) is
also an exception (below).

## Next, in order

1. **Finish the three-node relay test with separated boards.** The desk runs pass in Open mode,
   in Team mode, with a relay-key-only relay and for key rotation through a relay.
2. **Outdoor range test.**
3. **Power-loss, interrupted-flash and 24-hour soak tests.**
4. **Rekey and relay status** (security step 2b), with portal controls. The protocol freeze
   depends on it. See the [rotation and rekey design](../contributing/rotation-design.md).
5. **Core v1 protocol review.** Use the test results to decide what to freeze: the content
   types carried in opaque payloads (Q5), fragment and message size (Q3), and which prototype
   compatibility layers to remove. With owner approval, reflash the boards, reset the fixtures
   to the new baseline and declare core v1 (D41, D42).
6. **Resume feature work** on top of core v1, in agents and plugins (below).

## Alongside field qualification: signals add-on (D60)

A XIAO ESP32-C5 that listens to Wi-Fi, Bluetooth and drone Remote ID, on its own over USB or
through a Heltec V3's accessory port. The owner approved it as an exception to the portal pause.
Each phase's checks are in the [signals add-on design](../contributing/signals-design.md#delivery-order-and-acceptance).

1. **Finish the bench spike:** Bluetooth long range and Remote ID (each needs a transmitter), current
   draw and battery power through the Heltec (needs a meter), and a partial-duty Bluetooth scan.
   2.4 and 5 GHz listening and Bluetooth LE 1M already work.
2. **Check the Signals tab with the real add-on** in the portal (owner), and a Remote ID source for
   the Drones list. The firmware, agent and view are built.
3. **Accessory port on the Heltec V3**, and the same view through the node over USB and Bluetooth.
4. **Install and publish:** installer, CI build and board page.
5. **Sharing drone sightings** on a channel, agent-side.

## When the Android app is approved

The iOS app is live on the App Store, and the website's App Store buttons link to its listing.
When Google Play approves the Android app, replace its "Coming soon" button on the website
(`agents/site/index.html` and `agents/site/app/index.html`) with a link to its listing.

## Planned after core v1

### Messaging and map portal (Phase 2.3)

- Per-channel **auto-add** for shared map items, and an explicit channel choice when sharing
  (D43).
- One coherent pass over the map tools, which still feel unfinished end to end, including
  touch drawing.
- Choosing between several connected boards (needs per-device journaling first).

### Security (D50 steps 3 to 7)

- Background delivery to the mobile app.
- Device identity and private direct messages.
- Channel key rotation.
- Full team flows in the portal, including removing a member.
- Host key and release hardening, then an independent security review.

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
- **Desktop app (D58):** Bluetooth (a native bridge, with a BlueZ pairing agent on Linux), code
  signing for macOS and Windows, and automatic updates. The first release will be its first
  installs on Windows and Linux.
- **T1000-E (D57):** radio links with the ESP32 boards, Bluetooth pairing, the LED, button and
  battery voltage on the owner's unit; then a CI build so the live installer serves it.
- **Heltec V4 (D64):** on the owner's unit, an install from the installer page, a portal session, the
  screen, button, LED, battery and Bluetooth; the cause of its USB link hanging during repeated
  reconnects; then radio links with the other boards and a measurement of its output power.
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
| 3 — Encrypted channels | Apps encrypt; boards route ciphertext without keys. D50 extends this to trusted devices | Channel rotation, the remaining D50 steps and a security review |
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
