# Private direct messages

A direct message is for one person. Only your app and theirs can read it, and there is no way to send one unprotected.
You don't have to turn anything on. This page explains what you will see, and what to do when the app asks you
something.

The steps are the same in the phone app and the web app.

## Send one

1. Connect to your radio and open **Nodes**. If the person isn't there, select **Discover**.
2. Select **Message** next to their name, and write to them.
3. Keep both apps open for the first message. The two apps swap keys, and then it goes out by itself.

<p align="center">
  <img src="../assets/screenshots/phone-private.png" alt="Three phone screens: Comms with the plus menu open, a private conversation with Alpha 1, and the Share my location page." width="80%">
</p>

| You see | It means |
| --- | --- |
| **Waiting for Sam's key** | Your message hasn't left your app yet. See [below](#waiting-for-a-key) |
| **Reached their radio** | Sam's radio has the whole message |
| **Delivered** | Sam's app has opened it. It doesn't mean Sam has read it |
| **learned route** | Added to the two above when it went only through the radios it needed. [How that works](range.md#it-learns-the-best-route) |
| **You → Relay Ridge → Alpha 1** | The radios it went through, if you [turned that on](range.md#see-the-route-a-message-took) |
| **Sent, but not confirmed** | Your radio sent it, and no answer came. Sam may be out of range. **Send again** makes a new message |

## Waiting for a key

Your app needs a key from the other person's app before it can lock a message for them. The key comes from their **app**,
not their radio, so Sam needs Reaper Mesh open and connected to their radio.

- Your message waits, even if you close your app, and goes out when the key arrives. You can cancel it.
- The app asks for the key again after 10 minutes, 1 hour and 6 hours.
- If Sam is connected and nothing happens, choose **Ask again**.
- If you are together, scan Sam's code. That gets the key without using the radio.

## Check who you are talking to

The first key your app sees is trusted. To be sure it is really Sam's, do this once, in person:

1. Both open **Device → Private messages**.
2. Scan the code on each other's screen.

The conversation then shows **Verified**. The code is safe to show anyone. It only lets people write to you.

## If the app says someone's key changed

A new phone or an erased app causes this. So does someone pretending to be them. Nothing is blocked, and your messages
keep going to the key you already know.

1. Ask the person, in person or some other way, whether they changed phones.
2. If they did, scan their new code, or choose **Use new key…**.
3. If they didn't, choose **Keep old key**.

Once you have verified someone, only scanning their code can change their key.

## Use one radio with a phone and a browser

Both need the same private key. Otherwise the people you write to see your key keep changing.

1. On the device that already has the key, open **Device → Private messages** and select **Show private key…**.
2. On the other device, scan it.

> [!CAUTION]
> Anyone who sees that code can read your direct messages. Never photograph it or send it.

## Limits

- **If you erase an app without copying its key,** messages sent to the old key can't be read.
- **The first messages show which two radios are talking,** but not the words. That ends once a message each way has
  been opened.
- **People can tell that a radio is sending,** but not what it says.
- **It hasn't had an outside security review.** Direct messages have worked between two real radios. A phone and a
  browser sharing one radio hasn't been tested.

## If something looks wrong

| What you see | What to do |
| --- | --- |
| *Sam's app couldn't read this* | Sam may have a new phone or have erased the app. Ask, then scan Sam's code |
| The app says a message was hidden | It arrived without protection, so it could be from anyone. Reaper Mesh never sends those |
| You can't find the person | You can only write to a radio yours has heard. Move closer, or ask them to turn on **Reply to discovery** |

How it works, and what each layer protects, is in [Security and privacy](security.md#direct-messages).
