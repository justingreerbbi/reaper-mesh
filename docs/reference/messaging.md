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
disallowed control characters) before it is queued.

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
- The app validates every response, bounds every buffer and only shows complete, valid
  messages. Read retries stop after three attempts, and the app starts over 5 seconds later. No inbox operation sends or changes
  anything.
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

Every frame starts with `RME`, version byte `0x03` and a kind byte.

| Kind | Fields after the first 5 bytes | Size |
| --- | --- | --- |
| 1 Message | Sender key ID (4), recipient key ID (4), Noise message | 61 bytes plus the text, at most 963 bytes of text |
| 2 Receipt | The same. The text is 1 to 16 message references of 8 bytes | 61 bytes plus 8 for each |
| 3 Key request | Public key (32) | 37 |
| 4 Key answer | Public key (32) | 37 |
| 5 Unreadable | Recipient key ID (4), message reference (8) | 17 |

- **Encryption** is one `Noise_K_25519_ChaChaPoly_BLAKE2b` message. The prologue is the text
  `Reaper Mesh direct message`, the first 13 bytes of the frame, the channel ID (4 bytes, little-endian), then
  the sender's and recipient's node IDs (8 bytes each, in the order they are written). So a message can't be redirected or
  turned into a receipt. The ephemeral key is new for every message, and its first 8 bytes are the message's
  reference. The upload is made once and resent byte for byte.
- **Key IDs** are the first 4 bytes of BLAKE2b-512 over `Reaper Mesh key ID` and the public key. They only choose a key. Noise decides if it is right.
- **Kinds 3 to 5 are not authenticated.** A first key is remembered. A different one is only shown as a warning, and
  kind 5 only adds a hint to a sent message.
- **Kinds 2 to 5 are not messages.** An app never lists, counts or notifies about them, and never answers a receipt.
- **A direct message in any other form is not shown,** whether or not the sender's key is known.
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

| Payload | Long range | Fast |
| --- | ---: | ---: |
| 40 characters, open | 452 ms | 42 ms |
| 40 characters, private (101 bytes) | 677 ms | 64 ms |
| Receipt for one message (69 bytes) | 575 ms | 53 ms |
| Key request or answer (37 bytes) | 452 ms | 41 ms |
| Radio acknowledgment of any of these | 308 ms | 28 ms |

**Codes.** `RMID1.` holds a node ID and its public key. `RMPRIV1.` holds a node ID and the private key, and is accepted
only while that node is connected. Both are base64url JSON with `format`, `node` and `key`.

`tests/fixtures/private-messages-v1.json` has shared test vectors.

## Private locations

A position shared with chosen people (D76) is the text of a private direct message, or of an encrypted channel
message sent to `broadcast`. Apps take it off the message list, and never show, count or announce it.

`RLOC1:` and 20 characters of base64url, holding 15 bytes, little-endian:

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
- **Direct first.** With both, the one sent to this radio alone is shown, because any member of a channel can
  write as another.
- **No receipt** goes back for one, and none waits for a key: it is sent when it can be, or not at all.

The rules are in `packages/agent-core/private-location.ts`, and both apps read
`packages/protocol/fixtures/private-location-v1.json`.

## Live radio diagnostics

Welcome feature bit 5 advertises diagnostics. A radio query returns the settings revision,
probe result, effective state and reason, RX and TX counters, free heap and the minimum free
main-task stack. Since `v0.13.0` it also returns the RSSI and SNR of the last valid frame heard. It uses its own request counter, and only a matching outstanding request can
update the app's view. Three unanswered probes stop polling. Counters do not prove delivery.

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
