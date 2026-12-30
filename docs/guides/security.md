# Security and privacy

This page explains what Reaper Mesh protects, how to set each protection up, and where the
limits are. It describes what is built today. The approved plan for the rest is in
[Security architecture](../contributing/security-architecture.md) (decision D50).

> [!WARNING]
> None of this has had an independent security audit. Treat it as a well-designed first
> implementation, not a guarantee.

## What protects what

Reaper Mesh has four independent layers. Direct messages are always private. The others are your choice.

| Layer | Protects | Where the keys live | Set it up in |
| --- | --- | --- | --- |
| **Team network** | Who can read, send and relay over the radio at all, including discovery and positions | Relay key on the board; team key in the app, loaded into the board's memory | **Device → Radio network** |
| **Channel encryption** | The text of messages on one channel | Only in the apps. Boards never see channel keys | **Device → Channels** |
| **Private direct messages** | Messages between two people, always | Only in the apps. Boards never see them | Nothing to set up. To check someone, **Device → Private messages** |
| **Private location** | Where you are, for the people and private channels you choose | Uses the two above | **Device → Share my location** |
| **App PIN** | Keys and messages saved in this browser | In this browser | **Device → This app** |

**Open mode** is the alternative to a team: any Reaper Mesh radio can hear and join, and
discovery and positions are readable by anyone in range. Channel encryption still protects
message text in Open mode.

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

**Set it up:**

1. In **Comms**, select **+** and then **Create a channel**, or use **Device → Channels**. Create it with **Encrypt this channel** on (the default),
   or open an existing channel and select **Create a key**. If other people already encrypt the
   channel, scan their code instead. The app does not offer **Create a key** there, because a new key
   would not match theirs.
2. A channel made from Comms shows its code straight away. Otherwise select **Share**. The QR code is an `RMCH1` invite with the channel's ID, name and key.
3. Others select **+** and then **Join with a code**, or **Scan a channel QR code** in Device. The key is saved before the channel reaches their
   board, so nobody ends up half-joined.

Public has no code, because every board already has it and it has no key. Treat every code as a secret: anyone who sees it, even in a photo, can read the channel.

**How it behaves:**

- The app encrypts before the message leaves your phone or computer. Boards carry and store
  only ciphertext, and the radio acknowledgment means the board received the ciphertext, not
  that anyone decrypted it.
- **A channel with a key is always encrypted** (D69). The app sends only encrypted messages on it and
  hides unencrypted ones that arrive after the key, until you select **Show**.
- **Public is always open** (D72). Anyone nearby can read it, or everyone on your team if your board uses
  a team network. It can't be given a key.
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
- **Without the key, sending stops** (D71). An app sends nothing on a channel others are known to encrypt,
  or that you have not said is open, until you choose **Send unencrypted**. Both apps remember this apart
  from the messages, so deleting them changes nothing. Public is always open, so it is never held up.
- The web portal keeps up to 512 keys, including replaced ones. Past that, the oldest replaced key goes first, and a channel's current key is never dropped.
- Removing a channel from a board keeps its key in the browser, so rejoining restores its
  history. Keys belong to the channel ID, not the slot.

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
  digits. Then keys are encrypted at rest, and connecting, reloading or **Lock app** asks for the
  PIN, and so does opening the web portal without a device. Five wrong tries start a 30-second cooldown, growing to five minutes. There is no
  recovery if you forget it.
- **Erase everything in this browser** (type `WIPE` to confirm, also reachable from the lock
  screen) removes all Reaper Mesh keys, messages, settings and journals from this browser. It
  does not erase the board's settings or inbox, other browsers, or exported files. Messages
  still on the board may download again on reconnect. If the page closes before the web portal has
  finished, it finishes the next time it opens.

## Limits to know

- **Shared keys are shared.** Anyone with a channel key can read every message on it and send
  messages that look like they came from another member. Direct messages use each person's own key.
- **First contact is trusted.** The first key your app sees for a radio is believed. Someone nearby who answers in the
  other person's place could read and change what you both write, until you scan each other's codes.
- **A stolen private key** opens recorded messages that were sent to you, and lets the thief write to you as
  someone else. Making a new key means people see a warning.
- **Old recordings.** The app remembers the last 2,048 private messages so a recorded one can't be played back to
  you as new. One older than that could be.
- **Not forward-secret.** Someone who keeps an old key can read recordings made with it.
  Moving to a new channel protects new messages only.
- **Metadata shows.** Even encrypted, radios can see that traffic exists, its size and timing.
  In Open mode, discovery and announced positions are readable by anyone in range, and so is which radios
  send each other direct messages. A team network hides both from people outside the team.
- **The PIN is a convenience lock.** A 4–6 digit PIN cannot resist offline guessing of copied
  browser storage, and nothing protects an unlocked app from malicious extensions or malware.
- **The hosted portal's storage belongs to its domain.** Browsers isolate storage by origin, and
  the hosted portal has its own, <https://reapermesh.com>, so no other site can read its saved
  keys and messages. Anything else that runs on that origin could, so it serves only Reaper Mesh
  pages: the portal at `/web/`, the installer and the project's own static pages. Turn on the PIN, or run the portal from source, for more protection.
- **Plugins** never receive keys, but anything that runs inside the app must be trusted until
  code plugins run in an isolated sandbox (D40).

- **A shared location** can be kept by whoever receives it, even after you stop. Rounding hides where in the square
  you are, not when you cross into the next one. On a channel, every member can see it, and could send one in
  another member's name.
- **Map pictures** come from a map service on the internet, which sees which areas you look at. Reported positions
  still work without it.

## Technical details

The format, limits and codes for private direct messages are in
[Private direct messages](../reference/messaging.md#private-direct-messages).

### RME2 message envelope

An encrypted message is an `RME2` envelope. Integers are little-endian. The 61-byte header is
authenticated, followed by the ciphertext and a 16-byte Poly1305 tag. The maximum envelope is
1,024 bytes, so encrypted text is at most 947 bytes.

| Offset | Length | Value |
| --- | ---: | --- |
| 0 | 4 | ASCII `RME` and version byte `0x02` |
| 4 | 1 | Suite `1`: XChaCha20-Poly1305-IETF |
| 5 | 4 | Channel ID; must match the radio header |
| 9 | 8 | BLAKE2b-8 key identifier |
| 17 | 4 | Key epoch |
| 21 | 24 | Random XChaCha20 nonce |
| 45 | 16 | Random, stable envelope message ID |
| 61 | variable | Ciphertext followed by the 16-byte tag |

The additional authenticated data binds the header, the envelope ID, the channel ID, the sender
node ID and the destination. Retries reuse the saved ciphertext byte for byte; recovery after a
lost link only queries and never re-encrypts. Boards check the marker, version, suite, channel,
key ID, epoch and size; only apps do cryptography. Data starting with `RME` that is malformed is
rejected, never shown as text. Replay protection remembers the last 1,024 envelope IDs per app.

### Key storage

Without a PIN, keys are stored in browser storage without a password. With a PIN, they are
encrypted with a key derived by Argon2id and sealed with XChaCha20-Poly1305 (libsodium). The PIN
is never stored. Cooldown state survives reloads.

### Team codes and radio frames

A team code is `RMTEAM2.` followed by base64url JSON holding `format`, `name`, `generation`,
`epoch`, `relay`, `team`, `proof`, `proofStart` and `rotationHours`. It carries the keys for the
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
