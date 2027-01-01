# Public with Meshtastic and MeshCore

Meshtastic and MeshCore are two other LoRa radio networks. Reaper Mesh can send and receive on the public
channel each of them uses by default, so you can talk to people nearby who don't have Reaper Mesh.

It is a courtesy, not a main feature. It is **off by default**, it covers the **Public** channel only, and while it
is on **you will miss some messages, including your own group's**.

> [!WARNING]
> Leave this off when your group depends on its messages. Everything you send on Public with it on can be read by
> strangers, and may be copied to the internet.

## What you need

| | |
| --- | --- |
| **Board** | A [Heltec WiFi LoRa 32 V4](../boards/heltec-v4.md). No other board has the switch yet |
| **App** | Any of them, to turn it on or off: the [phone app](phone-app.md), the [web app](web-portal.md) or the [desktop app](desktop-app.md) |
| **Range setting** | Long range, the default. It pauses on Fast |
| **Radio network** | Open mode. On a team's network, Public stays inside the team and nothing goes out |
| **Region** | US |

The people you want to reach need their network's usual US settings. For Meshtastic that is the **Long Fast** preset
on its default channel. For MeshCore it is the **USA/Canada** setting on its Public channel. Some local groups use
other settings, and you won't hear them or be heard. The exact values are in the
[radio protocol](../reference/radio-protocol.md#public-with-other-networks).

## Turn it on

1. Connect your V4 and open **Device → Range and power**. The Public channel's page in **Device → Channels** has a
   link to it too.
2. Turn on **Meshtastic and MeshCore on Public**.
3. Read the warning and choose **Turn on**.
4. Select **Save**.

If the switch can't work with your other settings, the page says why. To stop, turn the switch off and save. The
radio then listens to Reaper Mesh all the time again.

## What changes on Public

- **What you type goes out three times:** on Reaper Mesh, on Meshtastic and on MeshCore. You write it once.
- **Messages from the other networks appear in Public**, marked with where they came from, such as
  *Sam via Meshtastic*.
- **A reminder sits above the message box** for as long as the switch works.
- **Messages are shorter.** MeshCore allows 160 bytes with your device's name included, so a device called
  "Trail Base" has 148 left. Most letters take one byte; accented letters and emoji take more. With the switch
  off, the limit is 1,024.
- **Sending takes longer.** A 40-character message uses about 1.5 seconds of sending time instead of about half a
  second, by calculation. It all counts against the radio's [airtime budget](../reference/radio-configuration.md).

## What stays on Reaper Mesh

Private channels, direct messages, reactions, shared map items, positions and discovery never go to the other networks.
Public messages you [sign](security.md#sign-what-you-send-on-public) stay on Reaper Mesh too, because the other networks
can't read them. You can't send a direct message to someone on Meshtastic or MeshCore, and they don't appear in **Nodes**.

## Why you miss messages

Your board has one radio, and each network uses a different frequency and settings. The board checks the three in
turn, about 20 times a second, and stays when it hears a message starting. While it receives or sends on one
network, it can't hear the others.

| Test, December 30, 2026 | Result |
| --- | --- |
| Meshtastic to the V4 | 19 of 20 arrived |
| The V4 to Meshtastic | 20 of 20 arrived |
| MeshCore, each way | 20 of 20 arrived |
| Reaper Mesh messages missed with the switch on | About 5 in 100 |
| Reaper Mesh messages missed with the switch off | None in 100 |

Both boards were side by side, at low power, with the other networks quiet. **Expect more misses where Meshtastic or
MeshCore is busy.** Your range may also be shorter. Neither has been measured. Direct messages are sent again when
the other radio doesn't confirm them, so they recover better than channel messages.

## Privacy

- **Anyone can read it.** Both networks publish the key to their default channel, so nothing there is private. Some
  people connect their radios to the internet, so your message can end up there too.
- **Your device's name goes with each message.** Choose a name you are happy for strangers to see, in
  **Device → General**.
- **Names you see are not checked.** Anyone on those networks can use any name, including one of your friends'.
  Never act on a name alone.

See [Security and privacy](security.md) for what protects your other messages.

## Not supported

- **Passing messages on.** Your board does not relay messages from the other networks, to Reaper Mesh boards or on
  their own networks. Only a board with the switch on hears them.
- **Joining the two networks.** Messages from Meshtastic are not sent to MeshCore, or the other way round.
- **Reactions.** You can't react to a message from the other networks. A reaction someone there sends you shows up as an
  ordinary message.
- **Delivery receipts.** *Broadcast sent* means your radio sent it. Nobody confirms a Public message.
- **Other channels, or a changed key.** Only the two default public channels work.

## If something looks wrong

| What you see | Why, and what to do |
| --- | --- |
| There is no switch | The board isn't a V4, or its firmware is older than this feature. [Update the firmware](flashing-firmware.md) |
| The switch is on but nothing arrives | Check for a note under the switch. Then check that the other person uses the default settings above |
| Someone on Meshtastic sees a number instead of your name | Meshtastic sends names separately, and your board sends yours at most every three hours. They missed it, and will see it after the next one |
| A Meshtastic sender shows as a number to you | Your board hasn't heard their name yet |
| Your own group's messages are missing | This is the cost of the switch. Turn it off, or use a second board for the other networks |

Reaper Mesh is not affiliated with Meshtastic or MeshCore. How the radio does this is in the
[radio protocol](../reference/radio-protocol.md#public-with-other-networks), and why it was built this way is in
[decision D75](../contributing/decisions.md#d75-public-with-meshtastic-and-meshcore).
