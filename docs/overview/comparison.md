# Reaper Mesh, Meshtastic and MeshCore

All three let people text each other over small LoRa radios with no internet. This page shows what each one has and
what it doesn't, so you can choose the right one.

**The short answer:**

- **Meshtastic** has the most features, the most boards and the most people using it. It is the safe choice if you want to
  join others near you.
- **MeshCore** is built for large networks with fixed repeaters.
- **Reaper Mesh** is a prototype, and has the fewest features of the three. It is for small groups who care most about
  private messages, and about knowing exactly how far each message got.

**How to read it:**

- ✅ means it is built and you can use it today. ❌ means it isn't there, or the project's docs don't mention it.
- A ✅ doesn't mean it is proven. When Reaper Mesh hasn't been tested with real radios, the explanation says so.
- The three use different radio formats. Radios running one can't talk to radios running another, apart from
  [Public on a Heltec V4](../guides/meshtastic-and-meshcore.md).

We make Reaper Mesh, so check anything that matters to you in the other projects' own docs, linked at the end. If
something is wrong or out of date, please [tell us](https://github.com/justingreerbbi/reaper-mesh/issues).

## The comparison

<!-- comparison:start, written by tools/comparison.ts from agents/comparison.json -->

Checked on December 31, 2026, for Reaper Mesh 0.20.0, Meshtastic 2.8.4 and MeshCore 1.19.0.

### Messages

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **Text without internet or cell service** | ✅ | ✅ | ✅ | All three send text from radio to radio. |
| **Group chats** | ✅ | ✅ | ✅ | Reaper Mesh and Meshtastic hold 8 channels on a radio. |
| **Private messages to one person** | ✅ | ✅ | ✅ | All three encrypt these for one person only. |
| **Messages longer than 200 bytes** | ✅ | ❌ | ❌ | Reaper Mesh takes 1,024 bytes on Public and about 900 on private chats. Meshtastic stops at 200 bytes and MeshCore at 133 characters. |
| **Tells you their radio got a private message** | ✅ | ✅ | ✅ | The other radio answers by itself. |
| **Tells you their app opened a private message** | ✅ | ❌ | ❌ | Reaper Mesh shows Delivered only then. It still does not mean they read it. |
| **Tells you a group message was picked up** | ❌ | ✅ | ✅ | Meshtastic and MeshCore show when another radio repeats it. Reaper Mesh only says that your radio sent it. |
| **Catch up on group messages you missed** | ❌ | ✅ | ✅ | Meshtastic has Store and Forward, and MeshCore has room servers. A Reaper Mesh radio keeps only the last 8 messages it received. |
| **Reactions** | ✅ | ✅ | ❌ | Reaper Mesh has six, not yet tried between real radios. MeshCore has none of its own. Some apps made by others send one as a short text. |
| **Replies to one message** | ❌ | ✅ | ❌ | A Reaper Mesh reply is just a new message. In MeshCore's app you can tag the person, but it does not show which message you mean. |
| **Quick ready-made messages** | ✅ | ✅ | ✅ | Reaper Mesh has six fixed ones. You can write your own in the other two. |
| **Voice** | ❌ | ✅ | ❌ | Experimental on Meshtastic, and only on 2.4 GHz radios. |

### Network and range

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **Passes messages on through other radios** | ✅ | ✅ | ✅ | Reaper Mesh has only done this with three radios on a desk. The other two run in large networks. |
| **More than 7 hops** | ❌ | ❌ | ✅ | Reaper Mesh allows 5 on Long range and 7 on Fast, with no setting for it. More than one has only been tried in simulation. Meshtastic allows up to 7, and MeshCore up to 64. |
| **Learns the best route** | ✅ | ✅ | ✅ | All three do this for private messages only. In Reaper Mesh a route through one relay has worked on a desk. Longer ones have only been tried in simulation. |
| **Special mode for fixed repeaters** | ✅ | ✅ | ✅ | In Reaper Mesh it is one switch, and new. The app lists repeaters apart from people. It can't be set up or changed from a distance, and has no sleep mode. |
| **See the route a message takes** | ✅ | ✅ | ✅ | Reaper Mesh does this for private messages, once you turn it on. It has shown one relay on a desk, and more only in simulation. Meshtastic has traceroute, and MeshCore has path tracing. Those can also test a route without a message. |
| **Tools to test your range** | ✅ | ✅ | ✅ | Reaper Mesh has a single test, and a field test with a map. Meshtastic has a range test. MeshCore has pings and traces. |
| **More than two range settings** | ❌ | ✅ | ✅ | Reaper Mesh has Long range and Fast. The others have many presets and custom settings. |
| **Works outside the US** | ❌ | ✅ | ✅ | Reaper Mesh only supports the US 915 MHz band. |
| **Link distant groups over the internet** | ❌ | ✅ | ❌ | Meshtastic can use MQTT. Reaper Mesh leaves this out on purpose. MeshCore's docs do not offer it. |
| **Talks to the other two networks** | ✅ | ❌ | ❌ | Public only, on a Heltec V4 only, and off by default. You may miss messages while it is on. |

### Map and location

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **Map with other people on it** | ✅ | ✅ | ✅ | In the apps. |
| **Share a point in a chat** | ✅ | ✅ | ✅ | Meshtastic calls these waypoints. MeshCore can share a position. |
| **Uses the GPS in the radio** | ❌ | ✅ | ✅ | Reaper Mesh uses your phone, your computer or a fixed point, even if the board has GPS. |
| **Share your location with chosen people only** | ✅ | ✅ | ✅ | Reaper Mesh sends live updates to up to four people or private channels, but this has not been tried on real radios. Meshtastic sets it for each channel. MeshCore can send a position in a private chat. |
| **Download a map area ahead of time** | ✅ | ✅ | ✅ | New in Reaper Mesh, and only tried on a computer so far. Streets work worldwide, and topo and satellite in the United States. MeshCore does this on its standalone devices, with map files on a memory card. It is coming to its phone app. |

### Security and privacy

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **Encrypted group chats** | ✅ | ✅ | ✅ | Each also has a default public channel that anyone can read. |
| **Detects a group message changed on the way** | ✅ | ✅ | ✅ | Optional in Meshtastic, from firmware 2.8.1. MeshCore uses a short, 2-byte check. |
| **Proves who wrote a group message** | ✅ | ✅ | ❌ | New in Reaper Mesh, and not yet tried in a group with real radios. In Meshtastic from firmware 2.8. Any MeshCore member can use any name. |
| **Hides who is writing to whom** | ✅ | ❌ | ❌ | New in Reaper Mesh, and not yet confirmed over the air. In Open mode the first messages between two people still show it. MeshCore sends a short form of both addresses. |
| **Keeps message keys off the radio** | ✅ | ❌ | ❌ | With Reaper Mesh they stay in the app, so a stolen radio does not give them away. |
| **Private network with keys that change by themselves** | ✅ | ❌ | ❌ | Reaper Mesh calls this a team. It worked on a desk before 0.14.0 and has not been tried on real radios since. |
| **Remove one person from a group** | ❌ | ❌ | ❌ | In all three you make a new channel or change the key, and share it again. |
| **Locks the data on a stolen radio** | ❌ | ✅ | ❌ | Meshtastic has special builds for this. A stolen Reaper Mesh radio gives up its settings and channel names. |
| **Old messages stay safe if a key leaks** | ❌ | ❌ | ❌ | None of them changes keys with every message. MeshCore's docs do not mention it. |
| **Checked by outside security experts** | ❌ | ❌ | ❌ | We found no full independent audit of any of them. Reaper Mesh has had no outside review at all. |

### Apps

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **iPhone app** | ✅ | ✅ | ✅ | The Reaper Mesh version in the App Store is older than its firmware and lacks its newest features. |
| **Android app** | ❌ | ✅ | ✅ | Reaper Mesh for Android is not out yet. |
| **Web app** | ✅ | ✅ | ✅ | All three need a browser that can reach the radio, such as Chrome or Edge. |
| **Desktop app to download** | ❌ | ✅ | ✅ | The Reaper Mesh one is built, but no download has been published. |
| **Works without a phone or computer** | ❌ | ✅ | ✅ | Some devices with a keyboard or touch screen can run the other two alone. A Reaper Mesh screen shows status and a count of new messages, never the messages. |
| **Works with ATAK** | ❌ | ✅ | ❌ | ATAK is a team map app. MeshCore's docs say it has no support for it. |
| **Try it without a radio** | ✅ | ✅ | ❌ | Reaper Mesh has a demo in the phone and web apps. Meshtastic can use a simulated radio, which takes some setup. MeshCore's docs do not mention one. |

### Radios

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **Install from a web page** | ✅ | ✅ | ✅ | Plug in the radio and pick it in the browser. |
| **Runs on dozens of boards** | ❌ | ✅ | ✅ | Reaper Mesh runs on six. Only two of them, the Heltec V4 and the T-Beam, have run 0.16.0 on real hardware. |
| **Update the radio without a cable** | ✅ | ✅ | ✅ | Each Reaper Mesh radio needs a cable once to get 0.19.0. Updating over Bluetooth is new and has run on one real radio, a Heltec V4. |
| **Change a distant radio over the air** | ❌ | ✅ | ✅ | Reaper Mesh needs USB or Bluetooth next to the radio. |
| **Saves battery by sleeping** | ❌ | ✅ | ✅ | Reaper Mesh radios stay awake, so batteries run down faster. MeshCore documents this for repeaters. |
| **Weather and other sensors** | ❌ | ✅ | ✅ | MeshCore sensor nodes need some programming. |

### How proven it is

| Feature | Reaper Mesh | Meshtastic | MeshCore | In plain words |
| --- | :---: | :---: | :---: | --- |
| **Used by many people for real** | ❌ | ✅ | ✅ | Reaper Mesh is a prototype used by its maker. Its farthest answered test is 1,521 m, from a truck. |
| **Everything is open source** | ❌ | ✅ | ❌ | The Reaper Mesh phone app is not public. MeshCore's firmware is open, but its main apps are not. |
| **All features are free** | ✅ | ✅ | ❌ | Some extras in MeshCore's apps and standalone firmware are paid. |

### Where this comes from

The Meshtastic and MeshCore columns come from these pages, read on December 31, 2026:

- **Meshtastic:** [Encryption](https://meshtastic.org/docs/overview/encryption/), [How the mesh works](https://meshtastic.org/docs/overview/mesh-algo/), [Messages and channels](https://meshtastic.org/docs/software/android/user/messages-and-channels/), [Radio settings](https://meshtastic.org/docs/configuration/radio/lora/), [Device roles](https://meshtastic.org/docs/configuration/radio/device/), [Store and Forward](https://meshtastic.org/docs/configuration/module/store-and-forward-module/), [Audio](https://meshtastic.org/docs/configuration/module/audio/), [Remote administration](https://meshtastic.org/docs/configuration/remote-admin/), [Map](https://meshtastic.org/docs/software/apple/user/map/), [Lockdown](https://meshtastic.org/docs/software/apple/user/lockdown/), [Integrations](https://meshtastic.org/docs/software/integrations/), [Devices](https://meshtastic.org/docs/hardware/devices/)
- **MeshCore:** [Questions and answers](https://docs.meshcore.io/faq/), [Packet format](https://docs.meshcore.io/packet_format/), [Message contents](https://docs.meshcore.io/payloads/), [Commands](https://docs.meshcore.io/cli_commands/), [Companion protocol](https://docs.meshcore.io/companion_protocol/), [Sensor nodes](https://blog.meshcore.io/2026/09/14/sensor-intro), [App changes](https://app.meshcore.nz/assets/CHANGELOG.md)

<!-- comparison:end -->

What Reaper Mesh has been tested with, in detail, is in [Status](status.md). Everything it can do is in
[Features](features.md).
