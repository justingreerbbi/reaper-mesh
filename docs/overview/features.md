# Features

Everything Reaper Mesh can do, where to find it, and how well it has been tested.

**Tested** tells you how sure we are:

- ✅ **Real radios:** it worked on real hardware.
- 🧪 **Not yet:** it is built and passes tests on a computer, but it hasn't been fully tried on real radios.

Version 0.14.0 changed the radio format, and only two boards, the Heltec V4 and the T-Beam, have run it or anything
newer. Both have run 0.16.0. The latest, 0.17.0, has not been on a radio yet. Features marked ✅ worked on real radios in some version, not all of them in
this one. [Status](status.md) has the exact evidence.

## Messages

| Feature | What it does | Tested | Learn more |
| --- | --- | :---: | --- |
| Public | Text to everyone nearby. Anyone can read it | ✅ | [Your first message](../guides/first-message.md) |
| Private channels | Group chats joined with a QR code, up to 7 on a radio | ✅ before 0.14.0 | [Private channels](../guides/private-channels.md) |
| Private direct messages | Text one person. Always encrypted | ✅ | [Private direct messages](../guides/direct-messages.md) |
| Delivery states | Shows if it was sent, reached their radio, or was opened by their app | ✅ | [Phone app](../guides/phone-app.md#messages) |
| Never sends twice | After a lost link, the app asks the radio what happened | ✅ | [How it works](how-it-works.md) |
| Signed messages | Shows who really wrote a channel message | 🧪 | [Security](../guides/security.md#channel-encryption) |
| Reactions | Six emoji to answer a message with, as private as the message | 🧪 | [Phone app](../guides/phone-app.md#reactions) |
| Quick phrases | Six ready-made messages, sent with two taps | ✅ | [Phone app](../guides/phone-app.md#messages) |
| Notifications | Tells you about new messages while the app is in the background | 🧪 | [Phone app](../guides/phone-app.md#notifications) |
| Meshtastic and MeshCore on Public | Reaches people on both networks. Heltec V4 only | ✅ | [Guide](../guides/meshtastic-and-meshcore.md) |

## Network and range

| Feature | What it does | Tested | Learn more |
| --- | --- | :---: | --- |
| Relaying | Passes messages on through up to 5 other radios on Long range, or 7 on Fast | ✅ one radio on a desk, 🧪 more than one | [Get more range](../guides/range.md) |
| Repeater mode | One switch for a radio you leave somewhere, and a check on how it is doing from nearby | ✅ on a desk, 🧪 over distance | [Set up a repeater](../guides/repeater.md) |
| Learns the best route | Private messages between two people go only through the radios they need | ✅ straight there and through one relay on a desk | [Get more range](../guides/range.md#it-learns-the-best-route) |
| Shows the route a message took | The name of each radio that passed on a private message, once you turn it on | ✅ straight there and through one relay on a desk | [Get more range](../guides/range.md#see-the-route-a-message-took) |
| Long range and Fast | Two settings: reach farther, or send faster | ✅ | [Get more range](../guides/range.md) |
| Transmit power | Low, medium or high, with Boost on the T-Beam | ✅ | [Hardware](../guides/hardware.md#transmit-power) |
| Team networks | A private radio network that outsiders can't read, use or relay | ✅ on a desk, before 0.14.0 | [Set up a team](../guides/teams.md) |
| Changing team keys | Moves the team to new keys by itself, every 24 hours unless you change it | ✅ on a desk, before 0.14.0 | [Set up a team](../guides/teams.md#keep-it-working) |
| Discovery | Finds who is in range | ✅ | [Discovery and position](../reference/discovery.md) |
| Repeaters listed apart | A repeater says what it is when it is found, so the app never offers to message it. Needs `v0.20.0` | 🧪 | [Set up a repeater](../guides/repeater.md#look-after-it) |
| Test a connection | One test shows how well two radios hear each other. A field test repeats it while you move | ✅ | [Get more range](../guides/range.md#measure-it) |

## Map and location

| Feature | What it does | Tested | Learn more |
| --- | --- | :---: | --- |
| Map | Shows people, points and areas, with three kinds of map | ✅ | [Use the map](../guides/map.md) |
| Offline maps | Downloads an area ahead of time: streets worldwide, topo and satellite in the US | 🧪 | [Use the map](../guides/map.md#before-you-lose-signal) |
| Points, areas and measuring | Marks places, and shows distance and direction | 🧪 | [Use the map](../guides/map.md#mark-and-measure) |
| Sharing map items | Sends a point or area in a chat. The other person accepts it first | 🧪 | [Use the map](../guides/map.md#share-a-point-or-area) |
| Share my location | Sends your place, encrypted, to people you choose | 🧪 | [Share your location](../guides/sharing-location.md) |
| Announced position | The radio tells everyone in range, or your team, where it is | ✅ | [Share your location](../guides/sharing-location.md#let-your-radio-announce-it) |
| Following and tracks | Keeps the map on you, and records where you went as GPX | 🧪 | [Use the map](../guides/map.md) |
| USB GPS | Uses a GPS receiver plugged into a computer | 🧪 | [Web portal](../guides/web-portal.md#usb-gps) |
| Plugins | Adds new kinds of map item to the web app | 🧪 | [Plugins](../guides/plugins.md) |

## Security

| Feature | What it does | Tested | Learn more |
| --- | --- | :---: | --- |
| Encryption | Protects direct messages and private channels, with the keys only in the apps | ✅ | [Security](../guides/security.md) |
| Hidden addresses | Strangers can't see who writes to whom | 🧪 | [What strangers can see](../guides/security.md#what-strangers-can-see) |
| Verified people | Scan someone's code to be sure who they are | 🧪 | [Direct messages](../guides/direct-messages.md#check-who-you-are-talking-to) |
| Random radio ID | Says nothing about your hardware, and you can change it | 🧪 | [New ID or erase](../guides/security.md#new-id-or-erase-a-radio) |
| App PIN | Locks messages and keys in the web and desktop apps | 🧪 | [Security](../guides/security.md#app-pin-and-local-wipe) |
| Erase | Clears the app, or empties the radio | 🧪 | [Security](../guides/security.md#new-id-or-erase-a-radio) |

No outside expert has reviewed any of this.

## Apps

| | iPhone | Web | Desktop |
| --- | :---: | :---: | :---: |
| Get it | [App Store](https://apps.apple.com/us/app/reaper-mesh/id6832375918), an older version | [reapermesh.com/web](https://reapermesh.com/web/) | [Build it yourself](../guides/desktop-app.md#build-it-yourself) for now |
| Connects by | Bluetooth | USB or Bluetooth | USB |
| Messages, map, nodes and settings | ✅ | ✅ | ✅ |
| Works without a radio, to try it | ✅ | ✅ | ✅ |
| [Walks you through getting started](../guides/first-message.md#let-the-app-show-you) | 🧪 In the next update | 🧪 | 🧪 |
| Downloads maps for offline use | ✅ | ✅ | ✅ |
| Opens without internet | ✅ | ✅ After opening it once online | ✅ |
| Gets messages in the background | ✅ | While the page is open | While the app is open |
| Plugins | ❌ | ✅ | ✅ |
| App PIN | ❌ The phone encrypts everything itself | ✅ | ✅ |
| Installs firmware | ❌ | ✅ [Installer](https://reapermesh.com/flash/) | ✅ |

Android isn't out yet.

## Radios

| Feature | What it does | Tested | Learn more |
| --- | --- | :---: | --- |
| Six boards | From a pocket tracker to a powerful Heltec V4 | 4 fully, 2 experimental | [Boards](../boards/README.md) |
| Install from the browser | Puts the firmware on over USB in about a minute | ✅ on some boards | [Flashing firmware](../guides/flashing-firmware.md) |
| Update without a cable | New firmware over Bluetooth from the web or phone app, once a radio has `v0.19.0` | On one board, a Heltec V4 | [Flashing firmware](../guides/flashing-firmware.md#update-without-a-cable) |
| Bluetooth pairing | Six-digit passkey, up to four phones or computers | ✅ | [Bluetooth](../reference/bluetooth.md) |
| Screen and buttons | Status, battery and how many new messages there are, on boards that have a screen | ✅ | [Device screen](../reference/device-display.md) |
| Status light | Off unless you turn it on | ✅ | [Device screen](../reference/device-display.md) |

## Not there yet

The radio's own GPS, sleep modes, Android, regions outside the US, sensors, and storing messages for
people who are away. The [comparison](comparison.md) shows more of what is missing, and the [roadmap](roadmap.md) says
what comes next.
