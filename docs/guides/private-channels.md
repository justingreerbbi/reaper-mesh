# Private channels

A private channel is a group chat that only the people you choose can read. You make it, show the others its QR code,
and they scan it. That is all the setup there is.

| | Who can read it |
| --- | --- |
| **Public** | Anyone nearby. Every radio has it, and it can't be made private |
| **A private channel** | Everyone who has its code |
| **A direct message** | You and one other person. See [Direct messages](security.md#direct-messages) |

The steps are the same in the phone app and the web app.

## Make a channel

1. Connect to your radio and open **Comms**.
2. Select **+**, then **Create a channel**.
3. Type a name of up to 8 letters, digits, `-` or `_`. You can't change it later.
4. Leave **Encrypt this channel** on, and select the **+** next to the name.
5. The channel's QR code appears. Let the others scan it, then select **Open conversation**.

<p align="center">
  <img src="../assets/screenshots/channel-create.png" alt="The New channel page in the web app: a name, Hikers, a plus button beside it, and Encrypt this channel turned on." width="80%">
</p>

## Join a channel

1. Connect to your own radio and open **Comms**.
2. Select **+**, then **Join with a code**.
3. Point the camera at the code on the other person's screen.
4. Check the name and that it says it is encrypted, then select **Join**. The conversation opens.

No camera? Paste the code as text. In the web app you can also choose a picture of it.

<p align="center">
  <img src="../assets/screenshots/channel-share.png" alt="The Share page in the web app: the channel's QR code, a warning that it contains the channel key, and buttons to open the conversation, download the code or copy it as text." width="80%">
</p>

## Add someone later

Open **Device → Channels**, choose the channel, and select **Share channel and key**. New people can read
messages from when they join. They don't get earlier ones.

**The code is the key.** Anyone who sees it can read the channel, even from a photo. Show it in person when you can. If
you have to send it, use an app you trust, not Public.

## Remove someone, or replace a leaked code

A channel keeps one key for life, so you can't take it back from one person. Start a new channel instead:

1. Create a channel with a new name.
2. Show its code only to the people you keep.
3. Ask everyone to open the old channel in **Device → Channels** and select **Remove channel from device**.

The person you left out keeps the messages they already have.

## Good to know

- **Everyone needs to be able to hear each other.** A code doesn't change your radio's settings. The whole group needs
  the same **Range** and the same **radio network**.
- **The key stays in your app, not in the radio.** If you use a phone and a browser with one radio, scan the code
  in both. If you erase the app, scan the code again.
- **No delivery receipts.** A channel message says **Broadcast sent** when your radio has sent it. Nobody confirms it.
- **Members share one key,** so the app can't prove which member wrote a message.
- **Eight channels** fit on a radio, with Public.

## If something looks wrong

| What you see | What to do |
| --- | --- |
| You joined, but no messages arrive | Compare **Range** and **Radio network** with someone in the group. They must match |
| *Encrypted message*, and that you don't have the key | Scan the channel's code in this app |
| Sending is off | Your app has no key for a channel that is, or may be, private. Scan its code. **Send unencrypted** lets anyone nearby read what you write |
| Someone uses a different key | One of you has an old or wrong code. Scan the code of the person who made the channel |
| The app asks to replace your key | The code you scanned has a different key from yours. Accept only if you trust the person showing it |
| *All 8 channel slots are in use* | Remove a channel you don't need |

How the encryption works, and its limits, are in [Security and privacy](security.md#channel-encryption).
