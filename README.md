<p align="center">
  <img src="docs/assets/banner.png" alt="Reaper Mesh: off-grid text messaging over LoRa radio. Open-source firmware for low-cost LoRa boards, with a browser app and a mobile app." width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-27591A?style=flat-square&labelColor=0c0e0b" alt="License: Apache 2.0"></a>
  <a href="https://github.com/justingreerbbi/reaper-mesh/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/justingreerbbi/reaper-mesh/checks.yml?branch=main&style=flat-square&labelColor=0c0e0b&label=checks" alt="Checks"></a>
  <a href="docs/overview/changelog.md"><img src="https://img.shields.io/badge/firmware-v0.17.0-27591A?style=flat-square&labelColor=0c0e0b" alt="Firmware v0.17.0"></a>
  <a href="docs/overview/status.md"><img src="https://img.shields.io/badge/status-prototype-B57A1E?style=flat-square&labelColor=0c0e0b" alt="Status: prototype"></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="docs/overview/how-it-works.md"><strong>How it works</strong></a> ·
  <a href="docs/guides/hardware.md"><strong>Hardware</strong></a> ·
  <a href="docs/README.md"><strong>Docs</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>Contribute</strong></a>
</p>

<br>

**Reaper Mesh** lets a group of people text each other over radio when there is no internet and
no cell service. Each person carries a small, inexpensive LoRa radio board and uses the web app
or the mobile app to send messages, see each other on a map and stay coordinated, with no
accounts and no cloud.

It is built for teams that need communication they can **depend on**: a deliberately small,
stable firmware core, messages that tell you exactly how far they got, and new features added in
the apps instead of the firmware, so your radios rarely need updating.

<br>

<h3 align="center">Get started in under a minute</h3>

<p align="center">
  <a href="https://reapermesh.com/web/"><img src="docs/assets/buttons/try-web-app.png" alt="Try the web app: runs in your browser, no radio needed" width="400"></a>
  &nbsp;
  <a href="https://reapermesh.com/flash/"><img src="docs/assets/buttons/install-firmware.png" alt="Install firmware: flash your board over USB" width="400"></a>
</p>

<p align="center">
  <sub><strong>No hardware yet?</strong> Open the web app and choose <strong>Use simulated radio</strong> to explore everything.<br>
  <strong>Have a board?</strong> The installer flashes it in about a minute from Chrome, Edge or Brave. Nothing to download.</sub>
</p>

<br>

## Why Reaper Mesh

- **Works off the grid.** Radio to radio, with no towers, Wi-Fi or servers in between.
- **Honest delivery.** Every message shows how far it really got. A direct message says *Reached
  their radio* when the other radio confirms it, and *Delivered* only once their app has opened it.
- **Never sends twice.** If a link drops mid-send, the app asks the radio what happened instead
  of guessing or resending.
- **Private when you need it.** Direct messages and private channels are always encrypted, and team networks keep
  outsiders from reading, sending or relaying on your network.
- **Cheap, open hardware.** Runs on low-cost LoRa boards from several makers; see the
  [board list](docs/boards/README.md).
- **Open source.** Firmware, web and desktop apps, protocol and docs, under the Apache 2.0 license.

It also lacks a lot that other projects have. See how it
**[compares with Meshtastic and MeshCore](docs/overview/comparison.md)**, feature by feature.

<br>

## See it in action

<p align="center">
  <img src="docs/assets/screenshots/mobile-app.png" alt="The Reaper Mesh mobile app: the Comms tab with channels and direct messages, the Map tab with nodes, the Nodes tab listing who has been heard and how far away, the Device tab with live radio status, and the Radio settings page." width="100%">
</p>

<p align="center"><sub>The Reaper Mesh mobile app, developed in its own repository. The version on the <a href="https://apps.apple.com/us/app/reaper-mesh/id6832375918">App Store</a> is older than these pictures, and <a href="docs/guides/phone-app.md">lacks some features</a>. Android follows.</sub></p>

<br>

<p align="center">
  <img src="docs/assets/screenshots/web-portal.png" alt="The Reaper Mesh web portal in a desktop browser, showing the Device tab: link status, radio mode, transmit power, nodes heard, packet counts, memory, and a list of settings pages." width="88%">
</p>

<p align="center"><sub>The web portal in this repository. It runs in Chrome, Edge or Brave and connects over USB or Bluetooth.</sub></p>

<br>

## How it works

```mermaid
flowchart LR
    A["Your phone or browser"] -- "USB or Bluetooth" --> B(["Your radio"])
    B -. "LoRa radio" .-> C(["Relay radio"])
    C -. "LoRa radio" .-> D(["Their radio"])
    D -- "USB or Bluetooth" --> E["Their phone or browser"]
```

1. **You write a message** in the app. On an encrypted channel, the app encrypts it first; the
   radio only ever sees scrambled bytes.
2. **Your radio sends it** over LoRa, within an airtime budget so no one floods the channel.
3. **Other radios relay it** a limited number of hops if needed.
4. **Their radio confirms a direct message**, and your app shows *Reached their radio*, then
   *Delivered* once their app has opened it.

The app and the radio speak an open, documented [protocol](docs/reference/protocol.md). The full
picture, in plain language, is in **[How Reaper Mesh works](docs/overview/how-it-works.md)**.

<br>

## What works today

| Status | Feature | What you get |
| :---: | --- | --- |
| ✅ | **Messaging** | Text up to 1,024 bytes, direct and channel, with acknowledgments |
| ✅ | **Private direct messages** | Only you and the other person's app can read them, with nothing to set up |
| ✅ | **Channels** | Up to 8 per radio, shared by QR code. [Make a private one](docs/guides/private-channels.md) |
| ✅ | **Channel encryption** | XChaCha20-Poly1305, keys kept only in the apps |
| ✅ | **Team networks** | Private radio networks with automatic key rotation |
| ✅ | **Discovery and positions** | See who is nearby, when they were heard and where they are |
| ✅ | **Map** | Points, areas, measuring and shared map items, with MGRS |
| ✅ | **Test a connection** | Shows how well two radios hear each other, once or while you walk or drive |
| ✅ | **Bluetooth and USB** | Pair a phone or browser with a passkey shown on the radio |
| ✅ | **On-device screen** | Status pages, button controls, battery and a status light |
| 🧪 | **Public with Meshtastic and MeshCore** | Optional, on the Heltec V4, and off by default. [What it does and what it costs](docs/guides/meshtastic-and-meshcore.md) |
| 🧪 | **Hidden headers and signatures** | Strangers can't see who writes to whom, and private channels show who really wrote a message. [What strangers can see](docs/guides/security.md#what-strangers-can-see) |
| 🧪 | **Private location sharing** | Share where you are, encrypted, with people and private channels you choose |
| 🧪 | **Offline maps** | Download an area before you go: streets worldwide, topo and satellite in the US. [How to](docs/guides/map.md#before-you-lose-signal) |
| 🧪 | **Reactions** | Answer a message with an emoji, as private as the message itself |
| 🧪 | **Desktop app** | The web app and installer for macOS, Windows and Linux. No download yet; [build it yourself](docs/guides/desktop-app.md) |
| 🧪 | **Learns the best route** | Private messages go only through the radios they need. Works through one relay on a desk. [How it works](docs/guides/range.md#it-learns-the-best-route) |
| 🧪 | **Shows the route** | Turn it on to see which radios passed on your private message. Works through one relay on a desk. [How to use it](docs/guides/range.md#see-the-route-a-message-took) |
| 🧪 | **Repeater mode** | One switch turns a radio into a repeater you can leave, and check on from nearby. Works on a desk; distance next. [Set one up](docs/guides/repeater.md) |
| 🧪 | **Relaying through a third radio** | Passes with three radios on a desk; separated radios next |
| 🧪 | **Range and long-run testing** | Answers from up to 1,521 m so far. Long-run tests are next; see the [roadmap](docs/overview/roadmap.md) |
| 🔜 | **GPS, sleep modes, code plugins, EU band** | On the [roadmap](docs/overview/roadmap.md) |

✅ verified on real hardware · 🧪 built, not fully tested on real radios · 🔜 planned.
Version 0.14.0 changed the radio format, and private channels and teams haven't been repeated on real radios
since. Every feature is in [Features](docs/overview/features.md), and the exact evidence is in
[Status](docs/overview/status.md).

<br>

## Quick start

**Try it right now, no radio and no install:** open the **[web app](https://reapermesh.com/web/)** in
Chrome, Edge or Brave and choose **Use simulated radio**. The simulated radio speaks the real
protocol, so you can send messages, explore the map and change settings exactly as you would with
a board.

**Or run it from source** with [Node.js](https://nodejs.org/) 24 or 25 and Git:

```sh
git clone https://github.com/justingreerbbi/reaper-mesh.git
cd reaper-mesh
npm ci --ignore-scripts
npm run dev:web
```

Open <http://127.0.0.1:5173/> and choose **Use simulated radio**. Then try replying to a
message, dropping a point on the map, or breaking the connection on purpose to watch the app
recover. The [Getting started guide](docs/guides/getting-started.md) walks you through it.

<br>

## Use real radios

1. **Get two boards** (three to test relaying): any mix from the
   [board list](docs/boards/README.md), 915 MHz version. [Hardware](docs/guides/hardware.md) says
   what else you need.
2. **Install the firmware** from your browser with the
   **[firmware installer](https://reapermesh.com/flash/)**: pick your board, plug it in, click Install.
   Prefer to build it yourself? See [Flashing firmware](docs/guides/flashing-firmware.md).
3. **Connect** each board in the **[web app](https://reapermesh.com/web/)** over USB, and follow
   **Finish setting up** on the **Device** tab: region, Mesh mode and a radio network.
4. **Say hello.** [Your first message with two radios](docs/guides/first-message.md) walks you through every step.

> [!WARNING]
> Always attach the antenna before transmitting. Reaper Mesh supports the **US 915 MHz** band
> only for now.

<br>

## Project status

> [!IMPORTANT]
> Reaper Mesh is a **working prototype** in active development. Two radios exchange messages
> reliably on the bench, three relay through each other on a desk, and first range tests have been
> done outdoors. Relaying between separated radios and long-running durability have not been
> field-tested, and the security design has not been independently audited. Do not rely on it for
> emergencies. Until core v1, updates may require reflashing all your radios.

What is verified, and how, is tracked honestly in [Status](docs/overview/status.md). What comes
next is in the [Roadmap](docs/overview/roadmap.md).

<br>

## Documentation

| I want to… | Start here |
| --- | --- |
| Understand what Reaper Mesh is | [How Reaper Mesh works](docs/overview/how-it-works.md) |
| See everything it can do | [Features](docs/overview/features.md) · [Comparison with Meshtastic and MeshCore](docs/overview/comparison.md) |
| Get a quick answer | [Common questions](docs/overview/faq.md) · [Troubleshooting](docs/guides/troubleshooting.md) |
| Try it without hardware | [Getting started](docs/guides/getting-started.md) |
| Send a first message with two radios | [Your first message](docs/guides/first-message.md) |
| Use the phone app | [Using the phone app](docs/guides/phone-app.md) |
| Write privately | [Private channels](docs/guides/private-channels.md) · [Direct messages](docs/guides/direct-messages.md) · [Teams](docs/guides/teams.md) |
| Show where I am | [Share your location](docs/guides/sharing-location.md) · [Use the map](docs/guides/map.md) |
| Reach farther | [Get more range](docs/guides/range.md) |
| Choose and flash a board | [Hardware](docs/guides/hardware.md) · [Firmware installer](https://reapermesh.com/flash/) · [Flashing firmware](docs/guides/flashing-firmware.md) |
| Use the web app day to day | [Web portal](docs/guides/web-portal.md) · [Security and privacy](docs/guides/security.md) |
| Talk to people on Meshtastic or MeshCore | [Public with Meshtastic and MeshCore](docs/guides/meshtastic-and-meshcore.md) |
| Extend the map | [Plugins](docs/guides/plugins.md) |
| Build my own app | [Build a mobile app](docs/guides/mobile-apps.md) · [Protocol](docs/reference/protocol.md) |
| Understand the internals | [Radio protocol](docs/reference/radio-protocol.md) · [Architecture](docs/contributing/plan.md) · [Decisions](docs/contributing/decisions.md) |

Everything is indexed in the [documentation home](docs/README.md).

<br>

## Contributing

Contributions are welcome, from a typo fix or a field-test report to a new board. Start with
**[CONTRIBUTING.md](CONTRIBUTING.md)**: it covers setup, the one design principle to know (keep
the firmware small, build features in the apps), commit format and the pull request checklist.

<details>
<summary><strong>Repository layout</strong></summary>

<br>

| Path | What's inside |
| --- | --- |
| [`firmware/`](firmware/) | Embedded C++17 components and one application folder per board |
| [`agents/web/`](agents/web/) | The web portal (TypeScript, Vite, Leaflet) |
| [`agents/desktop/`](agents/desktop/) | The desktop app for macOS, Windows and Linux (Tauri 2, Rust): the portal and installer with native USB |
| [`agents/flasher/`](agents/flasher/) | The browser firmware installer (TypeScript, Vite, esptool-js and nRF52 serial DFU) |
| [`agents/boards.json`](agents/boards.json) | The supported boards, which the website and installer list |
| [`packages/protocol/`](packages/protocol/) | The protocol schema, generated bindings and frozen compatibility fixtures |
| [`packages/agent-core/`](packages/agent-core/) | Transport-independent connection, sync, messaging and recovery logic |
| [`packages/simulator/`](packages/simulator/) | Simulated devices for tests and the portal |
| [`tests/`](tests/) | Host tests, including the real C++ firmware code compiled for your computer |
| [`tools/`](tools/) | Firmware build, install and packaging, and hardware test tools |
| [`examples/`](examples/) | Working examples, such as a [map plugin](examples/agents/web/plugins/field-survey/) |
| [`docs/`](docs/README.md) | All documentation |

</details>

<br>

## License

Reaper Mesh is licensed under the [Apache License 2.0](LICENSE). See [`NOTICE`](NOTICE) for
attribution and [Third-party notices](docs/contributing/third-party-notices.md) for bundled
dependencies.

Reaper Mesh uses its own protocol and is not affiliated with Meshtastic or MeshCore. A Heltec V4 can also
[use their default public channels](docs/guides/meshtastic-and-meshcore.md) from Public, when its owner turns that on.

<br>

<p align="center">
  <img src="docs/assets/brand/reaper-icon-rounded.svg" width="40" alt="Reaper Mesh logo">
</p>
