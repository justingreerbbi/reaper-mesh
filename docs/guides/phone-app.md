# Using the phone app

The Reaper Mesh app connects your phone to your radio over Bluetooth. You write on the phone, and the radio does the
sending. It needs no account, no internet and no cell signal. Only the map pictures come from the internet.

**Get it:** the iPhone app is on the [App Store](https://apps.apple.com/us/app/reaper-mesh/id6832375918). Android is
coming.

> [!IMPORTANT]
> The App Store has version 1.1.6 from November 2026. It is older than the current firmware. It has no **Range**
> setting, private direct messages, **Share my location** or **+** in Comms, and it can't swap direct messages with
> today's web app. Until the update is out, use the [web app](https://reapermesh.com/web/) with firmware `v0.14.0`.
> This page describes the version that is coming.

You also need a radio with Reaper Mesh on it. [Your first message with two radios](first-message.md) starts from the
beginning. To look around without one, tap **Try the demo** on the first screen.

<p align="center">
  <img src="../assets/screenshots/mobile-app.png" alt="Five screens of the app: Comms, Map, Nodes, Device and radio settings." width="100%">
</p>
<p align="center"><sub>The demo, with made-up people and places.</sub></p>

New here? The app offers [a short walkthrough](first-message.md#let-the-app-show-you) the first time you open it.

## Pair your radio

1. Hold the radio's **main button for 5 seconds**. Its [page](../boards/README.md) says which button that is.
2. In the app, tap **Search for radios** and pick the name on the radio's screen, such as Reaper-1A2B.
3. Type the 6-digit passkey from the radio's screen.

**If your radio has no screen,** like the T1000-E and RAK4631, plug it into a computer and connect to it in the
[web app](https://reapermesh.com/web/). Choose **Device → Bluetooth pairing → Start pairing**. The passkey shows on that page.

You only do this once. After that the app connects by itself when the radio is near.

## Finish setting up a new radio

If the radio can't send yet, the app shows **Finish setting up**. Tap it and follow the steps:

1. **Region:** choose **US**. Other regions aren't supported yet.
2. **Radio network:** choose **Use Open mode** to talk to anyone nearby, or create or join a team. Hold the radio's
   main button for 5 seconds first. It then allows the change for 2 minutes.
3. **Radio mode:** choose **Mesh**.

Settings are saved when you tap **Save**.

## The four tabs

| Tab | What you do there |
| --- | --- |
| **Comms** | Read and write messages, make channels and join them |
| **Map** | See who shares their position, drop points, draw areas and measure |
| **Nodes** | See whose radio yours has heard, when, and how far away. **Discover** asks who is in range |
| **Device** | See how your radio is doing, and change every setting |

Turn the phone on its side for a two-column layout. **Device → App settings → Screen orientation** can lock it, for a
phone on a mount.

## Messages

- **Public** reaches everyone nearby, and anyone can read it.
- **Private channels** are for your group. Tap **+** in **Comms**. See [Private channels](private-channels.md).
- **Direct messages** are for one person, and always private. Open **Nodes** and tap **Message**.
- **Who wrote it.** On a private channel each message is signed. *Signed, verified* means you scanned that person's code.
  *This may not be from Sam* means it wasn't signed with Sam's key. See
  [Security and privacy](security.md#channel-encryption).
- **Quick phrases** such as *Need help* or *All clear* sit above the message box. Tap once to choose and again to send.

Each message shows how far it got:

| State | Meaning |
| --- | --- |
| **Waiting for Sam's key** | A direct message can't go out yet. Sam needs their app open and connected to their radio. It then goes out by itself |
| **Broadcast sent** | Your radio sent a channel message. Nobody confirms those |
| **Sent, but not confirmed** | Your radio sent a direct message and no answer came. They may be out of range |
| **Reached their radio** | For a direct message, the other radio has it |
| **Delivered** | The other person's app has opened it. It doesn't mean they have read it |
| **Failed** | It couldn't be sent. The reason is next to it |
| **Outcome unknown** | The link to your radio dropped before the result came. **Check** asks the radio, and never sends twice |

**Send again** makes a new message. More about direct messages is in [Private direct messages](direct-messages.md).

### Reactions

Tap the smiley next to a message, or hold the message, and choose 👍 👎 ❤️ 😂 ‼️ or ❓. Tap your reaction again to take it
back.

<p align="center">
  <img src="../assets/screenshots/phone-reactions-route.png" alt="Two phone screens of the same private conversation: one with the six reactions open under a message, and one showing that a message went from You through Relay Ridge to Alpha 1." width="55%">
</p>

- **As private as the message.** On a private channel or in a direct message, only the people in it can see a reaction. On
  Public anyone can.
- **It uses airtime,** nearly as much as a short message. One 👍 from everyone in a big group adds up.
- **Everyone needs an updated app.** An older one lists a reaction as a message it can't read.
- **The radio counts it as a message.** Someone's radio may light up for a reaction, and it takes one of the 8 places the
  radio keeps for messages while their app is away.
- **Not for Meshtastic or MeshCore.** You can't react to their messages, and they don't see reactions.

Reactions haven't been tried between real radios yet.

## Notifications

The phone asks if the app may send notifications once your radio is set up, or after your first message.

Messages can arrive while you use another app or the screen is off, as long as the phone stays connected to the radio.
They stop if you close the app completely. **Device → App settings → Message notifications** chooses what shows: nothing,
the sender only, or the full text.

If the phone was away for a while, the radio keeps only its latest messages. The app tells you when some were missed.

## Sharing where you are

There are two ways, and both are off until you turn them on:

- **Device → Share my location** sends it, encrypted, to up to four people and private channels you choose. Pick how
  exact it is and for how long. It updates while the app is open on screen, and pauses in the background.
- **Device → Announce my position** has the radio announce it, exact or rounded to about 100 m or 1 km. In Open mode, anyone in range
  can see it. On a team, the whole team can. Turning it off also erases the place from the radio.

Anyone who receives your location can keep it after you stop. [Share your location](sharing-location.md) has the steps.

## Maps without internet

While you are still online, open **Map layers** and choose **Download this area**. Streets work worldwide, and Topo
and Satellite in the United States. Without internet, the map switches to your saved areas by itself. Messages,
positions and your saved points work without any map. See [Use the map](map.md#before-you-lose-signal).

## Using one radio with a phone and a computer

Both can use the same radio, but each has its own keys and messages. The first time, copy your private message key from
one to the other: **Device → Private messages → Show private key**, then scan it on the other one. Never photograph or
send that code. Scan each private channel's code in both.

## A new phone, or starting over

Everything is encrypted on your phone and is **not backed up**. Before you change phones, copy your private message
key as above, and have your channel codes at hand.

**Device → App settings → Erase everything on this phone** deletes messages, keys and maps from the phone. It doesn't
erase the radio or what other people have received.

## A new ID, or giving the radio away

**Device → Radio ID and reset** has both. **New ID** makes your radio look like a new one to everybody else, and
starts your conversations over. **Erase this radio** empties it. Hold the main button for 5 seconds first. See
[Security and privacy](security.md#new-id-or-erase-a-radio).

## Updating the radio

**Device → Update firmware** puts new firmware on your radio over Bluetooth, if it has `v0.19.0` or newer. Hold
the radio's main button for 5 seconds, then keep the app open until it is done. See
[Update without a cable](flashing-firmware.md#update-without-a-cable).

## If something looks wrong

| Problem | Try this |
| --- | --- |
| The radio isn't found | Hold its main button for 5 seconds again, and stay close. Check that Bluetooth is on and allowed for the app |
| Pairing fails, or it was paired before | Forget the radio in the phone's Bluetooth settings, then pair again |
| Nobody gets your messages | Everyone needs the same **Range** (in **Device → Range and power**) and the same **Radio network** |
| **Nodes** is empty | Tap **Discover**. Radios answer only if their owner turned on **Reply to discovery** |
| A setting won't save | Something else changed the radio first. Tap **Load latest** and try again |

More fixes are in [Troubleshooting](troubleshooting.md).

## Not in the phone app yet

- Installing firmware for the first time, or on a radio older than `v0.19.0`. Use the
  [installer](https://reapermesh.com/flash/) on a computer.
- Plugins. They work in the [web app](plugins.md).

More help is on the [support page](https://reapermesh.com/support/). To build your own app, see
[Build a mobile app](mobile-apps.md).
