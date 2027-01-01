# Troubleshooting

Find what you see, and try the fixes in order.

## Messages don't arrive

Check these on **both** radios. They must match:

1. **Region** is **US**, and **Mode** is **Mesh**.
2. **Range** is the same, Long range or Fast.
3. **Radio network** is the same: both in Open mode, or both on the same team.
4. The antenna is attached.

Then put the radios in the same room and try again. If that works, the problem is distance. See [Get more
range](range.md).

| It says | What to do |
| --- | --- |
| **Waiting for Sam's key** | Sam needs their app open and connected. See [Private direct messages](direct-messages.md#waiting-for-a-key) |
| **Sent, but not confirmed** | Their radio didn't answer. Move closer, then **Send again** |
| **Broadcast sent** | That is normal on a channel. Nobody confirms channel messages |
| **Outcome unknown** | The link to your own radio dropped. Select **Check**. It never sends twice |
| *Encrypted message*, and that you don't have the key | Scan the channel's code. See [Private channels](private-channels.md#if-something-looks-wrong) |

## You missed messages

A radio keeps only its **latest 8 messages** while no app is connected. Older ones are lost, and the app tells you
when that happened. Ask people to send them again.

After a radio restarts, connect your app once. Until then, the radio can't collect messages for your private channels.

Messages can reach a phone in the background, but not after you close the app completely.

## The computer doesn't find the radio

1. Try another USB cable. Many only charge.
2. Use Chrome, Edge or Brave. Safari and Firefox can't reach a radio.
3. Close anything else using it, such as another tab or the firmware installer.
4. Unplug the cable, wait a few seconds and plug it back in.

If the radio connected before and then went silent on USB, step 4 usually brings it back. This has happened now and
then with the Heltec V4, and the cause isn't known yet.

## Bluetooth won't pair

1. Hold the radio's main button for 5 seconds. Its [page](../boards/README.md) says which button that is.
2. Search again right away, close to the radio.
3. If it was paired before, forget it in the phone's Bluetooth settings first.
4. If four devices are paired already, the radio refuses another. Hold the main button for 15 seconds to forget them all.

**No screen, or no button?** Plug the radio into a computer, open the [web app](https://reapermesh.com/web/), and choose
**Device → Bluetooth pairing → Start pairing**. The passkey shows there.

## Nobody shows up in Nodes

- Select **Discover** and wait ten seconds.
- A radio only answers if its owner turned on **Reply to discovery**.
- A radio that isn't listed may still be on. Yours just hasn't heard it.

## Location and map

| Problem | What to do |
| --- | --- |
| The map is blank without internet | The app only keeps areas you have looked at. See [Use the map](map.md#before-you-lose-signal) |
| Someone isn't on the map | They have to share where they are. See [Share your location](sharing-location.md) |
| Someone is dimmed | Your radio hasn't heard them for 15 minutes. They may still be on |

## Settings won't save

Something else changed the radio first. Load the latest settings and make your change again.

## A firmware install stopped

Run the same install again. That has worked every time so far. See
[If something goes wrong](flashing-firmware.md#if-something-goes-wrong).

## Still stuck?

Email us from the [support page](https://reapermesh.com/support/), or [open an
issue](https://github.com/justingreerbbi/reaper-mesh/issues). Say which board you have, the firmware version, and the
app version. Don't include channel codes, team codes or keys.
