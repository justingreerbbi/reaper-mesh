# Security and privacy

This page explains what Reaper Mesh protects, how to set each protection up, and where the
limits are. It describes what is built today. The approved plan for the rest is in
[Security architecture](../contributing/security-architecture.md) (decision D50).

> [!WARNING]
> None of this has had an independent security audit. Treat it as a well-designed first
> implementation, not a guarantee.

## What protects what

Reaper Mesh has independent layers. Private channels and direct messages are always encrypted. The others are your choice.

| Layer | Protects | Where the keys live | Set it up in |
| --- | --- | --- | --- |
| **Team network** | Who can read, send and relay over the radio at all, including discovery and positions | Relay key on the board; team key in the app, loaded into the board's memory | **Device → Radio network** |
| **Channel encryption** | The text of messages on one channel, who wrote them, and that the channel exists | Only in the apps. Boards never see channel keys | **Device → Channels** |
| **Private direct messages** | Messages between two people, always | Only in the apps. Boards never see them | Nothing to set up. To check someone, **Device → Private messages** |
| **Private location** | Where you are, for the people and private channels you choose | Uses the two above | **Device → Share my location** |
| **App PIN** | Keys and messages saved in this browser | In this browser | **Device → This app** |

**Open mode** is the alternative to a team: any Reaper Mesh radio can hear and join, and
discovery and positions are readable by anyone in range. Private channels and direct messages
stay private in Open mode.

## What strangers can see

Every frame a radio sends looks like random bytes to someone without your keys (D77). What is left for each kind of
receiver:

| | Outsider, you are on a team | Outsider, you are in Open mode | Someone on your team |
| --- | --- | --- | --- |
| That a radio is sending, when, and how long | Yes | Yes | Yes |
| **Public** messages, with name and radio ID | No | Yes | Yes |
| A position or name your radio announces | No | Yes | Yes |
| **Private channel:** the words, who writes, which channel | No | No | No |
| **Direct message:** the words | No | No | No |
| **Direct message:** who writes to whom | No | Only the first ones, until you have each other's key | The same |

Your radio's ID is a random number (D78). It says nothing about the hardware, and you can change it
([New ID or erase](#new-id-or-erase-a-radio)).

## Team networks

A team is a private radio network. Radios outside it cannot read your traffic, send into it, or
relay it.

**Set up a team:**

1. Connect a board over USB and open **Device → Radio network**.
2. Select **Create** to make a new team, or **scan** a teammate's team QR code.
3. Choose **Add this radio to the team**, or **Add as a relay only** for a radio that just
   forwards traffic. Adding a radio needs a USB cable, or the board's main button held for
   5 seconds when connected over Bluetooth.
4. Share the team code with teammates **in person**. Anyone who has it can join and read team
   traffic.

**How it behaves:**

- A board forgets its team key when it restarts, and the app reloads it on connect. So a
  member radio only works once an app that holds the keys connects to it. A relay radio never
  holds the team key at all.
- **Keys rotate automatically**, every 24 hours by default (6 hours to 7 days, or
  **Rotate now**). Rotation needs one radio on the team connected to an app on the team, since
  boards have no clock. Other radios follow when they hear it, and messages carry on across a
  rotation. Rotation limits what a key stolen later can read; it does not remove anyone.
- The page warns you if keys move well ahead of schedule (which can mean a wrong clock or
  someone misusing the keys), or when the team is running low on rotations (it has 4,096). A
  radio that was off for more than 1,024 rotations must be added again.
- Scanning a later code for a team you already have keeps your radios and moves you to the
  newer keys. An older code changes nothing.
- **There is no member removal yet.** To remove someone, create a new team and add every radio
  again.

## Channel encryption

Channel encryption keeps message text private between the people who have the channel's key.

**Set it up:** [Private channels](private-channels.md) has the steps to make, join and leave one. The QR code is an
`RMCH1` invite with the channel's ID, name and key. When someone scans it, the key is saved before the channel reaches
their board, so nobody ends up half-joined.

Public has no code, because every board already has it and it has no key. Treat every code as a secret: anyone who sees it, even in a photo, can read the channel.

**How it behaves:**

- **Messages are signed** (D79). Each one carries proof of which radio's app wrote it, so another member can't write as
  you. Your app gets the other members' keys by itself, encrypted on the channel. **Signed, verified** means you
  scanned that person's code. **Signed** means it matches the key your app has for them. If a message is not signed
  with their key, it says *This may not be from Sam*.
- The app encrypts before the message leaves your phone or computer. Boards carry and store
  only ciphertext, and the radio acknowledgment means the board received the ciphertext, not
  that anyone decrypted it.
- **Every channel but Public has a key** (D81), and is always encrypted. There is no way to send open on one.
  An unencrypted message that arrives on one is hidden until you select **Show**.
- **Public is always open** (D72). Anyone nearby can read it, or everyone on your team if your board uses
  a team network. It can't be given a key. You can [sign what you send there](#sign-what-you-send-on-public).
- **Public can reach Meshtastic and MeshCore** (D75), on a Heltec V4 with the switch on. Then strangers can read
  what you send there with your device's name, and may copy it to the internet. Names on messages from those
  networks are not checked: anyone can use any name. Private channels and direct messages never go there. See
  [Public with Meshtastic and MeshCore](meshtastic-and-meshcore.md#privacy).
- **A channel keeps one key for life.** If a code leaks or a phone is lost, create a new channel,
  share its code only with the people you keep, and have everyone remove the old channel. The person
  you shut out keeps the messages they already have, and can still use the old channel with anyone
  who has not removed it.
- **A code can replace a wrong key** (D70). If a code's key differs from the one your app has for that
  channel, the app asks before replacing it and says when the code is older than your key. Your
  messages then use the code's key. The old key is kept only for reading messages.
- **Without the key, nothing goes out.** The app asks you to scan the channel's code. A channel from an older version
  that never had a key gets one with **Create a key**, and then everyone else scans the new code.
- **After a radio restarts, connect an app to it.** The app tells the radio which private channels and people to listen
  for, and the radio forgets that when it restarts. Until an app connects, it passes those messages on for others but
  can't keep them for you. **The other radio then never confirms them.**
- The web portal keeps up to 512 keys, including replaced ones. Past that, the oldest replaced key goes first, and a channel's current key is never dropped.
- Removing a channel from a board keeps its key in the browser, so rejoining restores its
  history. Keys belong to the channel ID, not the slot.

## Sign what you send on Public

**Device → Channels → Public → Sign what I send on Public** adds proof that a message came from your radio (D80).
Others see **Signed**, or **Signed, verified** if they scanned your code. It is off by default, for two reasons:

- **It links your messages.** The signature is the same key's each time, so a stranger can tell that two messages are
  from the same person, even after you change your radio's name.
- **Signed messages don't go to Meshtastic or MeshCore,** which can't read them.

Anyone can still read a signed message, and most Public messages are not signed. **Not signed** proves nothing either
way. If someone you know always signs and then doesn't, check with them.

## Direct messages

A direct message can only be read by your app and the other person's (D73). Everyone else on the channel, on
your team, or holding either radio sees only scrambled bytes. There is nothing to turn on, and no way to send one open.

**How it behaves:**

- Your app makes a pair of keys for each radio you connect. The **private key** stays in the app. The **public
  key** is sent to the other person's app when you first write to each other.
- **If their key hasn't arrived,** your message waits in your app, even across a restart, and says
  *Waiting for Sam's key*. Sam needs Reaper Mesh open and connected to their radio, because the key comes from
  the app and not the radio. Your message goes out by itself when the key arrives, or you can cancel it.
  The app asks again after 10 minutes, 1 hour and 6 hours, and shows when it last asked. Sam's radio
  holds a request until an app connects, unless it restarts first. If nothing happens once Sam is connected,
  choose **Ask again**.
  **Scan Sam's code** gets the key without the radio.
- **If someone uses a new key as them,** the app tells you. A new phone or a wiped browser causes this, and so
  does someone pretending to be them. Nothing is blocked, and your messages still go only to the key you know. Ask
  the person before you choose **Use new key…**, or scan their code. A verified key only changes by scanning.
  After **Keep old key**, a stranger can't bring the notice back just by sending more keys.
- **To be sure who it is,** open **Device → Private messages** and scan each other's code in person. The chat then
  shows **Verified**.
- **The first messages show who they are between.** The other person's radio can only recognize a hidden one once their
  app has your key. So until something from them has opened in your app, the radio header names both of you. The words
  are private from the start. Scanning each other's codes doesn't change that; one message each way does.
- **Reached their radio** means the board has it. **Delivered** means their app opened it, not that they
  read it. *Sam's app couldn't read this* is a hint that anyone could fake, so it never changes a key.
- **An open direct message is never shown.** Reaper Mesh doesn't send them, so one that arrives could be from
  anyone. The chat says that something was hidden, and you get no notification for it.

**Using one radio with a phone and a browser:** both need the same private key, or the other person sees your key
keep changing. The first time you connect, the app asks. On the device that has the key, open **Device →
Private messages** and select **Show private key…**, then scan it on the other one. Anyone who sees that code can read your
direct messages, so never photograph or send it.

If you erase an app without copying its key, messages sent to the old key can't be read. The people you write to
are warned that your key changed.

## App PIN and local wipe

- **PIN lock** is optional and off by default. Turn it on in **Device → This app** with 4–6
  digits. Then keys, private messages and places (the map, recorded tracks, field tests and where people were heard) are
  encrypted at rest (D82), and connecting, reloading or **Lock app** asks for the
  PIN, and so does opening the web portal without a device. Five wrong tries start a 30-second cooldown, growing to five minutes. There is no
  recovery if you forget it.
- **Erase everything in this browser** (type `WIPE` to confirm, also reachable from the lock
  screen) removes all Reaper Mesh keys, messages, settings and journals from this browser. It
  does not erase the board's settings or inbox, other browsers, or exported files. Messages
  still on the board may download again on reconnect. If the page closes before the web portal has
  finished, it finishes the next time it opens.

## New ID or erase a radio

In the web portal both are in **Device → Storage → This radio's ID**. In the phone app they are in **Device → Radio
ID and reset**.

- **New ID** gives the radio a new random ID (D78). Settings, channels and team stay. To everyone else it is a new
  radio: conversations start over, and keys are exchanged again. **The name stays,** so change it too if you don't want
  to be recognized. Radios that were set up before this version still use their chip's own number, which never changes
  and is also what other firmware on that board shows. A new ID ends that.
- **Erase this radio** removes its settings, channels, team, position, paired phones and messages. Do this before you
  sell or give one away. It needs the USB cable, or the main button held for 5 seconds.

A radio is not encrypted inside. Someone who takes yours can read its settings, the channel names, the last fixed
position while sharing is on, and its team's relay key. They can't read your private channels or direct messages,
because those keys are only in the apps.

## Limits to know

- **Shared keys are shared.** Anyone with a channel's code can read every message on it. Signatures show who wrote each
  one, but only against a key you can trust: a member your app has no key for yet shows as *not checked yet*.
- **First contact is trusted.** The first key your app sees for a radio is believed. Someone nearby who answers in the
  other person's place could read and change what you both write, until you scan each other's codes. The same key checks
  their signatures, so scanning a code settles both.
- **A stolen private key** opens recorded messages that were sent to you, and lets the thief write to you as
  someone else. Making a new key means people see a warning.
- **Old recordings.** The app remembers the last 2,048 private messages so a recorded one can't be played back to
  you as new. One older than that could be.
- **Not forward-secret.** Someone who keeps an old key can read recordings made with it.
  Moving to a new channel protects new messages only.
- **Being on the air shows.** Anyone can tell that a radio is sending, when and for how long, and with the right
  equipment where it is. Message lengths are only rounded. In Open mode the first messages between two people name
  both radios, and discovery and announced positions are readable by anyone in range.
- **Open mode can be disturbed.** Anyone can send made-up names, positions and Public messages there, or start a
  conversation as someone new. They can't write on your private channels, or confirm your messages in someone's
  place once your apps have each other's keys. Nothing stops someone from jamming the radio.
- **A radio that restarted** may accept one recorded message again, until it has heard the sender. Apps recognize it by its
  ID and don't show it twice.
- **The PIN is a convenience lock.** A 4–6 digit PIN cannot resist offline guessing of copied
  browser storage, and nothing protects an unlocked app from malicious extensions or malware.
- **The hosted portal's storage belongs to its domain.** Browsers isolate storage by origin, and
  the hosted portal has its own, <https://reapermesh.com>, so no other site can read its saved
  keys and messages. Anything else that runs on that origin could, so it serves only Reaper Mesh
  pages: the portal at `/web/`, the installer and the project's own static pages. Turn on the PIN, or run the portal from source, for more protection.
- **Plugins** never receive keys, but anything that runs inside the app must be trusted until
  code plugins run in an isolated sandbox (D40).

- **A shared location** can be kept by whoever receives it, even after you stop. Rounding hides where in the square
  you are, not when you cross into the next one. On a channel, every member can see it. One that is signed with
  someone else's key is ignored.
- **Map pictures** come from a map service on the internet, which sees which areas you look at. Reported positions
  still work without it.

## Technical details

The format, limits and codes for private direct messages are in
[Private direct messages](../reference/messaging.md#private-direct-messages).

### Channel messages and signatures

An encrypted channel message is an `RME4` envelope: XChaCha20-Poly1305 around a typed, dated and signed content. The
signature is XEdDSA, made with the same key pair as your direct messages. The layout, what each signature covers and
the limits are in [Channel messages](../reference/messaging.md#channel-messages). The bytes that hide who a packet is
between are in [Hidden packets](../reference/radio-protocol.md#hidden-packets).

A retry reuses the saved ciphertext byte for byte, and recovery after a lost link only queries. Boards carry the bytes
without looking at them. Anything that starts with `RME` and isn't valid is refused, never shown as text. An app
remembers the last 1,024 envelopes, to refuse a recorded one.

### Key storage

Without a PIN, keys are stored in browser storage without a password. With a PIN, they are
encrypted with a key derived by Argon2id and sealed with XChaCha20-Poly1305 (libsodium). The PIN
is never stored. Cooldown state survives reloads.

### Team codes and radio frames

A team code is `RMTEAM2.` followed by base64url JSON holding `format`, `name`, `generation`,
`epoch`, `relay`, `team`, `proof`, `proofStart` and `rotationHours`. The cover key that hides the epoch is worked out from it. It carries the keys for the
current epoch only, so someone joining cannot read traffic recorded before then. How frames are
sealed, how epochs and proofs work and what each radio stores are in
[Radio protocol](../reference/radio-protocol.md) and the
[rotation design](../contributing/rotation-design.md).

### Test it on hardware

With both radios on and browser connections closed. The check adds a private channel named `QaTemp` to each
radio and removes it afterward, so each needs one free channel:

```sh
node tools/hardware-encryption-smoke.ts .tools/espressif/python_env/idf5.5_py3.12_env/bin/python \
  /dev/cu.usbserial-0001 /dev/cu.wchusbserial57700003341
```
