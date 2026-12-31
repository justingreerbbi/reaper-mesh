# Messaging and inbox v1

How a message is accepted over USB, what each delivery state means, and how an app reads the
board's inbox. What protects a message is in [Security and privacy](../guides/security.md) and
[Radio protocol](radio-protocol.md).

## Limits

| Bound | Value |
| --- | --- |
| Text per message | 1,024 UTF-8 bytes, nonempty |
| Message records on the board | 8 |
| Owner sequence marks per boot | 8, never evicted |
| Pending uploads per app | 1 |
| Board inbox | 8 complete messages in a ring |
| App sent history | 160 rolling entries, of which up to 32 may be unresolved |
| App received history | 192 entries in the web portal; the oldest of the busiest conversation goes first |

Configuration and message commands have separate request-ID namespaces.

## Uploading a message

Text crosses USB in 32-byte binary chunks, each encoded as at most 64 lowercase hex characters,
so UTF-8 characters may span chunks. A message has at most 32 chunks, indexed from zero, and
every chunk but the last holds exactly 32 bytes. The whole text is validated (UTF-8, no
disallowed control characters) before it is queued. The text limit is lower for anything encrypted or signed:

| Where | Most text |
| --- | ---: |
| Public | 1,024 bytes |
| Public, signed | 951 bytes |
| A private channel | 907 bytes |
| A direct message | 958 bytes |

A message binds its request ID, origin boot, channel, destination, chunk count and contents. A
duplicate with different content is rejected and the original is unchanged. A partial upload
expires after 5 seconds, and queued or in-flight work after 60 seconds. Expiry never reopens an
ID for execution.

## Delivery states

| State | Meaning |
| --- | --- |
| `receiving` | Chunks are arriving over USB |
| `queued` | Accepted into the board's volatile queue |
| `transmitted` | The radio sent every fragment. Not delivery |
| `acknowledged` | The addressed destination accepted the complete message. Never a read receipt |
| `failed` | Could not be sent, or no acknowledgment in time |
| `rejected` | Refused by the board, with a reason |
| `unknown` | The outcome could not be established, for example after a reboot |

A status carries the request ID, state, a bitmap of received chunks, an optional stable message
ID and a reason. Recovery uses a separate read-only query and never replays chunks after a link
change. Message records and owner marks survive a USB reconnect but not a reboot, so an
earlier boot's outcomes stay unknown even if matching text is seen later. A new message ID
combines the boot identity and a device counter.

**Broadcasts** (destination `broadcast`) never produce acknowledgments. A transmitted broadcast
is complete for the sender, and the app keeps that fact across disconnects and reloads, shown as
*Broadcast transmitted · no recipient acknowledgment*. A unicast stays unconfirmed at
transmitted until it is acknowledged or fails.

**Local delivery:** sending to the connected board's own node ID puts the message straight into
its inbox and reports `acknowledged` with reason `local-delivery`, without claiming a radio
transmission. This makes one-board testing meaningful. Remote sends need mesh mode, a working
radio, a confirmed US board and antenna, and airtime; otherwise they fail rather than pretend.

## Reading the inbox

Welcome feature bit 6, with `inboxVersion` 1 and `inboxCapacity` 8, advertises inbox retrieval.
The inbox has its own sequence space, separate from configuration revisions.

- **Query/head** returns the oldest and latest sequence numbers.
- **Read/item** returns one 32-byte chunk of one message, as lowercase hex. Each item repeats
  the origin, stable message ID, channel ID and chunk metadata. A missing reply identifies an
  evicted or invalid request.
- The app validates every response, bounds every buffer and only shows complete, valid messages. Read retries stop
  after three attempts, and the app starts over 5 seconds later. No inbox operation sends or changes anything.
- On reconnect to the same board and boot, a completed cursor is kept and a partial read
  restarts from its first chunk. A new boot resets the cursor. Gaps from eviction are shown,
  never hidden.

**Inbox version 2** adds the original radio destination (`broadcast` or the addressed node),
which lets apps keep channel broadcasts out of direct-message threads. Version-1 items have no
destination, so apps show them only in their channel.

An inbox item may hold bytes that are neither text nor a known envelope. See
[Agent features, payloads and inbox alert](protocol.md#agent-features-payloads-and-inbox-alert-d50).

## Private direct messages

Built in the apps (D73). To a device these are opaque payloads, which it accepts since `v0.8.0`. They are sent to one
node on channel 0. Any other length or kind is rejected.

Every frame starts with `RME`, version byte `0x03` and a kind byte. How the radio hides who a frame is between is in
[Hidden packets](radio-protocol.md#hidden-packets).

| Kind | Fields after the first 5 bytes | Size |
| --- | --- | --- |
| 6 Message | Sender key ID (4), recipient key ID (4), Noise message holding a [content](#content) | 66 bytes plus the text, at most 958 bytes of text |
| 1 Old message | The same, holding bare text. Only read, so saved history still opens | 61 bytes plus the text |
| 2 Receipt | The same. The text is 1 to 16 message references of 8 bytes | 61 bytes plus 8 for each |
| 3 Key request | Public key (32) | 37 |
| 4 Key answer | Public key (32) | 37 |
| 5 Unreadable | Recipient key ID (4), message reference (8) | 17 |

- **Encryption** is one `Noise_K_25519_ChaChaPoly_BLAKE2b` message. The prologue is the text
  `Reaper Mesh direct message`, the first 13 bytes of the frame, the channel ID (4 bytes, little-endian), then
  the sender's and recipient's node IDs (8 bytes each, in the order they are written). So a message can't be redirected or
  turned into a receipt. The ephemeral key is new for every message, and its first 8 bytes are the message's
  reference. The upload is made once and resent byte for byte.
- **Key IDs** are the first 4 bytes of BLAKE2b-512 over `Reaper Mesh key ID` and the public key. They only choose a
  key. Noise decides if it is right.
- **Kinds 3 to 5 are not authenticated.** A first key is remembered. A different one is only shown as a warning, and
  kind 5 only adds a hint to a sent message.
- **Kinds 2 to 5 are not messages.** An app never lists, counts or notifies about them, and never answers a receipt.
- **A direct message in any other form is not shown,** whether or not the sender's key is known.
- **Open header first.** A radio can only recognize a hidden packet if its app has your key. So what an app sends
  someone names both ends in its header until something from them, sealed to this radio's key, has opened. After that
  everything between the two is hidden. Key requests and answers always have an open header. The words are encrypted
  either way.
- **Checking a key.** When a message is not acknowledged, the app asks for the person's key again, at most every 6
  hours. If they changed phones, nothing else would tell it, because their radio no longer recognizes yours.
- **Repeats** are refused by the full ephemeral key. An app remembers 2,048 in total, and the contact with the most
  loses its own oldest first.

| Limit | Value |
| --- | --- |
| Key requests to one node | On the first message, then after 10 minutes, 1 hour and 6 hours while a message waits. **Ask again** after 1 minute |
| Key requests in all | 12 an hour |
| Answers and unreadable hints | 50 seconds apart for one node and kind, 4 an hour for one node, 8 an hour for strangers and 8 for known contacts. A hint that has to wait names the newest message |
| Receipts | After 3 seconds, at least 15 seconds apart and 60 an hour for one node |
| Kept | 512 contacts, 64 waiting messages, the words of 256 sent messages |

Calculated airtime for one frame, from the firmware's own formula and not measured on air:

| Frame | Bytes on air | Long range | Fast |
| --- | ---: | ---: | ---: |
| Public, 40 characters | 98 | 517 ms | 42 ms |
| Public, 40 characters, signed | 171 | 804 ms | 69 ms |
| Private channel, 40 characters | 217 | 968 ms | 86 ms |
| Direct message, 40 characters | 165 | 763 ms | 67 ms |
| Receipt for one message | 133 | 661 ms | 56 ms |
| Key request or answer | 95 | 517 ms | 41 ms |
| Radio acknowledgment, hidden, on a learned route | 53 | 354 ms | 26 ms |
| Radio acknowledgment, hidden, that makes a route | 61 | 395 ms | 29 ms |
| The same two, when the message asked for its route | 62 and 70 | 395 ms and 415 ms | 30 ms and 33 ms |
| Radio acknowledgment, open header | 58 | 374 ms | 28 ms |
| Private location to a person | 149 | 722 ms | 62 ms |
| Private location to a channel | 201 | 906 ms | 79 ms |
| Reaction to a direct message | 133 | 661 ms | 56 ms |
| Reaction on a private channel | 185 | 845 ms | 74 ms |
| Reaction on Public | 76 | 435 ms | 35 ms |
| Reaction on Public, signed | 140 | 681 ms | 58 ms |

A private channel message of up to 43 characters fits one frame. The signature is 64 bytes of it.

**Codes.** `RMID1.` holds a node ID and its public key. `RMPRIV1.` holds a node ID and the private key, and is accepted
only while that node is connected. Both are base64url JSON with `format`, `node` and `key`.

`tests/fixtures/private-messages-v1.json` has shared test vectors.

## Content

What is inside every encrypted channel message, direct message and signed Public message (D79):

| Bytes | Field |
| --- | --- |
| 0 | Type. The top bit is set when a signature follows the body |
| 1–4 | When it was written, seconds since 1970, little-endian |
| 5… | Body |

| Type | Body |
| --- | --- |
| 1 Words | UTF-8 text |
| 2 Map item | The JSON of an [`RMAP1`](map-sharing.md) message |
| 3 Position | The 15 bytes of a [private location](#private-locations) |
| 4 Key wanted | A node ID (8). Asks that node to show its public key. Channels only |
| 5 My key | A public key (32), signed with it. Channels only |
| 6 Reaction | Which message (8), then which [reaction](#reactions) (1) |

A type an app doesn't know is shown as *From a newer version of Reaper Mesh*. A message is marked **Written …** when it
says it was written more than 10 minutes before it arrived, which shows one that was held back or recorded. The time is
the sender's own and can be wrong.

## Channel messages

An encrypted channel message is an `RME4` envelope:

| Bytes | Field |
| --- | --- |
| 0–3 | `RME` and version byte `0x04` |
| 4–7 | The first 4 bytes of the key's ID |
| 8–31 | Random nonce. It is also the message's identity |
| 32… | Content, sealed with XChaCha20-Poly1305-IETF, and its 16-byte tag |

- The additional data is `Reaper Mesh channel message`, the 32 header bytes, the channel ID (4) and the sender's node ID
  (8). The envelope doesn't carry the channel or the sender, because the radio header does, and a message moved to
  another channel or sender doesn't open.
- The **signature** covers `Reaper Mesh signed channel message`, the channel ID, the sender's node ID, the whole key ID
  (8), the nonce and the content. So a member can't pass someone's signed message off as new, or as sent elsewhere.
- Apps keep the nonces of recent messages and refuse a repeat.
- Every channel but Public needs a key (D81). An app shows nothing that arrives on one without encryption.

**Signed Public** (D80) is `RME` and version byte `0x05`, the content and the signature, readable by anyone. The
signature covers `Reaper Mesh signed public message`, channel 0, the sender's node ID and the content. It is off by
default and is not sent to other networks.

**Signatures** are XEdDSA with the key pair a radio's app already has for direct messages. A signature is an ordinary
Ed25519 signature, checked strictly. There is no second key, so the key you checked by scanning is the one that proves
who wrote a message.

| Shown | Meaning |
| --- | --- |
| Signed, verified | Matches the key you scanned |
| Signed | Matches the key this app has for them, not checked in person |
| Signed with an old key | Matches a key they used before the one you accepted |
| Signed, not checked yet | This app doesn't have their key |
| *This may not be from …* | Doesn't match the key this app has for them |
| Not signed | Proves nothing. Usual on Public |

**Getting a key for a channel.** When someone signs with a key the app doesn't have, it waits 5 to 20 seconds and then
asks on the channel, encrypted like everything there. One answer serves everyone. It asks again after 2 minutes, 30
minutes and 6 hours, at most 6 times an hour in all, and an answer goes out at most every 5 minutes. On Public nothing
is asked by itself: choose **Get their key**.

`packages/protocol/fixtures/channel-messages-v4.json` has shared test vectors for both apps.

## Private locations

A position shared with chosen people (D76) is the content of a private direct message, or of an encrypted channel
message sent to `broadcast`. Apps take it off the message list, and never show, count or announce it.

Inside an app it is `RLOC1:` and 20 characters of base64url. On air it is only the 15 bytes, little-endian:

| Bytes | Field | Meaning |
| --- | --- | --- |
| 0 | Kind | `0` exact, `1` rounded to about 100 m, `2` to about 1 km, `16` stopped sharing |
| 1–4 | Latitude | Degrees × 10⁷, offset by 90° |
| 5–8 | Longitude | Degrees × 10⁷, offset by 180° |
| 9–12 | Sent | Seconds since 1970, always later than the sender's last |
| 13–14 | Minutes | How much longer it is shared for, `0` for no end |

A stopped message has zeros for everything but its kind and time.

- **Only counts encrypted.** The same text in an open message is shown as text.
- **Newest wins.** A receiver ignores one that isn't newer than the last from that person the same way, so a recording
  moves nobody. A time more than 10 minutes ahead counts as now.
- **Dropped** on a stopped message, at its end time, or 24 hours after it was sent.
- **Signed on a channel.** Every member has the channel's key, so a position there counts only if its signature is not
  someone else's. An app that can't sign yet doesn't send one.
- **Direct first.** With both, the one sent to this radio alone is shown.
- **One receipt** goes back for the first one from someone, so their app knows it can hide the rest. No others do, and
  none waits for a key: it is sent when it can be, or not at all.

The rules are in `packages/agent-core/private-location.ts`, and both apps read
`packages/protocol/fixtures/private-location-v1.json`.

## Reactions

A reaction (D84) is the content of a direct message, of an encrypted channel message, or of a signed message on Public.
Without signing, one on Public is `RME` and version byte `0x06`, then the content: 18 bytes that anyone can read. That
format holds a reaction and nothing else. Apps never list, count or announce one.

| Number | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Reaction | Taken back | 👍 | 👎 | ❤️ | 😂 | ‼️ | ❓ |

Numbers never change meaning, and an app ignores one that it doesn't know.

**Which message** is the first 8 bytes of BLAKE2b-512 over `Reaper Mesh reaction`, the message's sender (node ID, 8), and
the whole encrypted payload as sent. On Public it is the message's ID on the radio, as text, in place of the payload.

- **Newest wins.** Each person has one reaction on a message. One that isn't newer than their last is ignored, so a
  recording changes nothing. The time always goes up, even if the sender's clock doesn't.
- **Same conversation only.** The message has to be here, in the conversation the reaction came in, and from someone else.
  Otherwise the reaction is dropped, also when it arrives before its message.
- **Signed on a channel.** One without a signature, or with someone else's, doesn't count. An app that can't sign yet
  doesn't send one. On Public an unsigned one counts, and like any message there it could be from anyone.
- **No receipt,** except the first from someone whose header still names both ends, as for a position.
- **Never bridged.** A radio passes nothing that starts with `RME` to other networks. Messages from them can't be
  reacted to.
- **Kept** with their message, for 256 messages and 24 other people on each, behind the app PIN if there is one.

| When | What happens |
| --- | --- |
| Chosen | Waits 2 seconds, so a change of mind sends nothing |
| The radio is busy | Waits for the person's own messages and any reaction before it |
| Not sent after 60 seconds | Given up. Never sent later by itself |
| No answer to a direct one | Shown as *may not have arrived*. **Try again** sends a new one |

**The radio can't tell it from a message.** It takes one of the 8 places in the board's inbox and sets off its new message
signals.

The rules are in `packages/agent-core/reactions.ts`, and both apps read `packages/protocol/fixtures/reactions-v1.json`.

## Live radio diagnostics

Welcome feature bit 5 advertises diagnostics. A radio query returns the settings revision, probe result, effective
state and reason, RX and TX counters, free heap and the minimum free main-task stack. Since `v0.13.0` it also returns
the RSSI and SNR of the last valid frame heard. It uses its own request counter, and only a matching outstanding
request can update the app's view. Three unanswered probes stop polling. Counters do not prove delivery.

The radio driver works behind bounded SPI operations and fails closed if a transfer times out.
A probe at boot never transmits. Listen mode never transmits, including acknowledgments and
relays. A settings change cancels pending radio work first (`radio-config-changed`); it cannot
recall a signal already sent.

## Required tests

Chunk reordering, duplication and conflicts; invalid UTF-8; maximum size; assembly timeout and
its exact boundary; queue and owner exhaustion; receipt eviction; lost acceptance and reconnect
query; reboot ambiguity; acknowledgment and timeout races; refusing broadcast acknowledgments;
no state regressions; and bounded retry budgets. Real radio delivery is a separate hardware
gate.
