# Independent Reaper Mesh radio protocol v3

This is a Reaper protocol, not Meshtastic interoperability. A radio transmits only after its antenna, board and
regional profile checks pass and a network is chosen; simulation cannot establish legal operation or RF reliability.

Version 3 ([D77](../contributing/decisions.md#d77-radio-format-that-hides-who-and-where)) builds on the keys of
[D50](../contributing/decisions.md#d50-trusted-device-security-model) and replaces version 2 outright (D42).
[D85](../contributing/decisions.md#d85-learned-routes) added [route notes](#route-notes) in `v0.15.0`, which `v0.14.0`
can't read. Both times every radio must be updated together. The format has had no independent security review.

## Which keys a radio holds

| Network | Relay key | Team key | What the radio does |
| --- | --- | --- | --- |
| Not chosen | None | None | Sends nothing and accepts nothing. Radio status reason `network-not-chosen`. This is how a radio starts |
| Open | Published | Published | Everything, with no privacy and no protection against injection |
| Team, team key not loaded | In flash | None | Forwards valid frames it cannot read and sends nothing of its own. Reason `team-key-needed` |
| Team, team key loaded | In flash | In memory, from its agent | Everything. A reboot loses the team key |

Sending to or from a radio's own inbox over USB does not depend on any of this. How an agent chooses a network is in
[Radio network](protocol.md#radio-network-d50). Keys rotate as described in [Epochs](#epochs).

## Frame

All multibyte integers are unsigned little endian. Unknown versions are rejected.

| Offset | Bytes | Protected by | Meaning |
| --- | --- | --- | --- |
| 0 | 1 | Relay tag | Version `3` in the low four bits. The high four bits are flags: bit 4 marks a [network frame](#network-frames), bit 5 a frame with a [route note](#route-notes), and the others must be zero |
| 1 | 1 | Relay tag, except hops | Remaining hops in bits 0–2, hop limit in bits 4–6, other bits zero; hops may not exceed the limit |
| 2 | 8 | Relay tag | Random nonce, unique per frame |
| 10 | 4 | Relay tag | Epoch (2 bytes) and two zero bytes, [covered](#the-covered-epoch) so only this network's radios can read them |
| 14 | 32 | Team key | [Packet header](#packet-header), or the start of a [hidden packet](#hidden-packets) |
| 46 | N | Team key | Fragment body, 0–160 bytes |
| 46+N | 8 | Relay tag | Team tag |
| 54+N | 4 | Itself | Relay tag |

An outsider sees the first byte, the hop count, the length and random bytes. Nothing in a frame says which network it
belongs to, who sent it or who it is for. The first byte does show a private message between two people or its answer
([what a route gives away](#what-a-route-gives-away)).

### Packet header

| Offset | Bytes | Meaning |
| --- | --- | --- |
| 14 | 1 | Kind: 1 data, 2 destination ACK, 3 beacon, 4 discovery request, 5 presence reply, 6 link test, 7 link test answer, 8 hidden |
| 15 | 4 | Channel ID; any value except `ffffffff` |
| 19 | 8 | Original sender node ID |
| 27 | 8 | Original destination ID, or all-ones broadcast |
| 35 | 4 | Sender boot counter; nonzero |
| 39 | 4 | Sender sequence; nonzero |
| 43 | 1 | Fragment count in the high four bits, zero-based index in the low four bits |
| 44 | 2 | Whole message length |

The overhead of a frame with this header is 58 bytes, so a maximum frame is 218 bytes. N comes from the frame length.
Unknown versions, other flag bits, impossible hop values and lengths outside 27–218 bytes are rejected before any
cryptography runs. A network frame has its own layout and length. A radio forwards an authentic frame of a kind it
doesn't know, so a later kind can cross older radios.

### Hidden packets

In Open mode everyone holds the frame key, and on a team every member does. So the header above is only used where
there is nothing to hide or no key to hide it with: Public, discovery, and a first message between two people. For a
private channel, and for two people whose apps know each other, the packet has kind 8 and its header is under an
**address key** that only they hold (D77).

| Offset | Bytes | Meaning |
| --- | --- | --- |
| 14 | 1 | Kind 8 |
| 15 | 2 | Address, new in every frame |
| 17 | 12 or 20 | Sealed: hidden header |
| … | M | Sealed: body, padded with zeros to a multiple of 16 bytes |
| … | 8 | Hidden tag |

The team tag and relay tag follow as before. The overhead is 57 bytes on a channel. Between two people it is 49, plus a
[route note](#route-notes) of 4 or 12 bytes, or 21 more in an ACK that shows its route.

| Hidden header field | Bytes | Meaning |
| --- | --- | --- |
| Kind | 1 | 1 data, 2 ACK, 6 link test or 7 its answer. Bit 7 is set when the node with the higher ID sent it |
| Fragments | 1 | As above |
| Length | 2 | Whole message length |
| Boot counter, sequence | 4 + 4 | As above |
| Sender node ID | 8 | On a channel only. Between two people, bit 7 and the key say who sent it |

- **Keys.** From a 32-byte address key, the find key is HMAC-SHA-256 over `reaper-v3 find` and the header key is
  HMAC-SHA-256 over `reaper-v3 header`. The address is the first 2 bytes of HMAC-SHA-256, keyed with the find key,
  over the frame nonce.
- **Sealing.** AES-256-CCM under the header key, with an 8-byte tag. The nonce is the frame nonce and five zero
  bytes. The additional data is the kind and address.
- **Finding.** A radio works out the address each of its keys would give this nonce, and tries only those that match.
  With no key that fits, it knows only that the frame belongs to its network, and forwards it.
- **ACKs and link tests** between two people are hidden the same way, so an acknowledgment gives nothing away and
  can't be forged by a stranger.
- **Never by accident.** A radio refuses to send on a private channel, or to a person, without the address key. It
  reports `address-needed`. Only an app that asks for an open header gets one, and never on a private channel.

**Where address keys come from.** Apps work them out one way from keys the radio never sees, and load them each time
they connect ([Address keys](protocol.md#address-keys-d77)). With one, a radio can tell whose a message is. It can't
read it.

| For | Address key: the first 32 bytes of BLAKE2b-512 over |
| --- | --- |
| A private channel | `Reaper Mesh channel address`, the channel key (32), the channel ID (4) |
| Two people | `Reaper Mesh direct address`, their X25519 shared secret (32), both node IDs (8 each) with the lower first, then both public keys (32 each) in the same order |

A radio holds seven channels and 64 people in memory only. When the list of people is full, the one used longest ago
makes room. After a restart it recognizes no hidden packet until an app connects, though it still relays them.

**Keys.** Each generation starts from two independent random 32-byte seeds, one for the relay chain and one for the
team chain, so a relay key reveals nothing about the team key. All derivations use HMAC-SHA-256, keyed with the chain
key, over an ASCII label:

| Output | Chain | Label |
| --- | --- | --- |
| Next chain key | Either | `reaper-v3 ratchet` |
| Relay tag key | Relay | `reaper-v3 relay tag` |
| Frame key | Team | `reaper-v3 frame` |

Each chain moves forward by its next chain key, and they share one epoch number.

Open mode uses published chains at epoch 0: HMAC-SHA-256 keyed with the ASCII string `reaper-v3 open` over `relay`,
over `team`, and over `cover` for the cover key. These provide no secrecy.

### The covered epoch

A radio has to read a frame's epoch before it can check the frame. Sent in the clear, the epoch would let anyone tell
one team from another and count its days. So those 4 bytes are XORed with the first 4 bytes of HMAC-SHA-256 over the
frame nonce, keyed with the team's **cover key**. That key is HMAC-SHA-256 over `reaper-v3 cover`, keyed with the last
seed of the proof chain. It never changes, every radio of the team holds it, relays included, and it opens nothing
else. If the two bytes after the epoch aren't zero, the frame is another network's and the radio drops it there.

**Sealing.** The additional data is the 14 clear bytes with the hops bits set to zero. Encrypt bytes 14 to 46+N with
AES-256-CCM using the frame key, an 8-byte tag and a 13-byte nonce made of the frame nonce, the epoch and three zero
bytes. The relay tag is the first 4 bytes of HMAC-SHA-256, keyed with the relay tag key, over the additional data, the
ciphertext and the team tag.

**Receiving.** A radio checks the layout, then the covered epoch and the relay tag. A radio holding only the relay key
stops there and may forward the frame, decrementing hops. A radio holding the team key then authenticates and
decrypts, and validates every field before publishing any of it. A valid relay tag proves only that the sender holds
the relay key, so a stolen relay can get junk forwarded but cannot produce a frame that passes the team tag.

Field rules: a nonzero sender that is not broadcast, a nonzero destination, a nonzero boot counter and sequence,
consistent fragment fields, ACKs with no body and a unicast destination, and controls on channel 0 in a single
fragment. Parsers reject trailing data and impossible lengths, and no allocation is driven by untrusted values.

## Route notes

A frame whose first byte is `0x23` has a route note between the clear bytes and the encrypted packet, which then
starts 4 or 12 bytes later, or 25 or 33 when the note has names. Only [hidden packets](#hidden-packets) between two
people have one, and only messages and their ACKs. A radio drops a frame with a note on anything else. [Learned
routes](#learned-routes) says how the notes are used.

| Note field | Bytes | Meaning |
| --- | --- | --- |
| Kind | 1 | Low two bits: 1 learn, 2 follow, 3 answer. Bit 2: the message asks for its route. Bit 3: the ACK has names. High four bits: the radios that have joined so far, 0–7, in an answer only |
| Label | 3 | Learn: the mark of the radio that sent this copy. Answer: the mark of the radio it names. Follow: shows which route |
| Route key | 8 | In an answer only |
| Names | 21 | With bit 3 only: seven places of 3 bytes, for the radios on the route, filled from the recipient outward. 0 is empty |

- **Mask.** The note is XORed with the first bytes of HMAC-SHA-256 over `reaper-v3 route note` and the frame nonce, keyed
  with the relay tag key. The names are XORed with the first bytes of the same HMAC over `reaper-v3 route names`
  instead. Any radio of the network can read and replace the note, relay-only radios included.
- **Tags.** The relay tag covers the note, and a radio that changes the note makes a new one. The team tag does not cover
  it, because relays have to change it. The rest of the packet is protected as before.
- **Mark.** The first 3 bytes of HMAC-SHA-256 over `reaper-v3 route mark` and the frame nonce, keyed with the radio's own
  random seed. It is new for every frame and means nothing to any other radio.
- **Route key.** The first 8 bytes of HMAC-SHA-256 over `reaper-v3 route key` and the nonce of the ACK, keyed with the
  find key of the two people. Both can work it out, so the sender refuses an answer whose key was changed.
- **Follow label.** The first 3 bytes of HMAC-SHA-256 over `reaper-v3 follow` and the frame nonce, keyed with the
  route key. It is different in every frame, and only radios holding the route key can recognize it.

A mark or follow label that comes out as 0 is written as 1.

## Epochs

Keys rotate automatically (D52), with no change to any frame. Agents decide when, because a board has no clock. The
design and the reasons for it are in [Rotation and rekey design](../contributing/rotation-design.md).

**Epoch proofs.** A generation has a chain of 4,096 proofs, 32 bytes each, from a random seed that only agents hold.
The last epoch's proof is the seed, and the proof for epoch `e - 1` is HMAC-SHA-256, keyed with the proof for epoch
`e`, over `reaper-v3 epoch proof`. So a later proof gives every earlier one and never a later one, and a relay key
cannot produce one. A proof is public once released.

**What a radio holds.** In flash: the relay chain at its **floor**, the newest **proven** epoch, and that epoch's
proof. A member also holds the team chain in memory at its **sending epoch**, and the previous epoch's frame key.

**Rules.**

- **Forwarding.** A frame at epoch `E` passes when `floor ≤ E ≤ floor + 1024` and its relay tag is valid for `E`.
  Passing changes nothing stored, so forwarding never depends on hearing a proof.
- **Erasing.** Only a proof moves the floor. A proof for `E` must be for a newer epoch, within 1,024 of the proven
  one, and hash forward to the proof held. The floor becomes `E - 1`, so the previous epoch still works, and the
  earlier chain is gone from flash in that write. A radio forwards a proof only when it was new, so each radio sends
  each proof at most once.
- **Members.** A valid team tag from a newer epoch moves the sending epoch up. So does a proof. A member reads its
  sending epoch and the one before, and rejects older frames.
- **Cost.** Reaching an epoch that isn't cached means hashing forward. A radio caches four epochs. Up to 4 hashes are
  free, and more draw on a budget of 1,024 that refills at 64 a second, with the frame dropped when it runs out. This
  bounds the work that frames with no valid tag can cause. Measured on `v0.10.0`, a full walk takes about 260 ms on
  the Heltec and 560 ms on the T-Beam, and holds up the main loop for that long.
- **Traffic.** An epoch change is not a key change. Queued messages and the radio carry on across it.
- **Open mode** stays at epoch 0, and rejects network frames.

A radio more than 1,024 epochs behind can no longer verify the team and needs filling again.

## Network frames

A network frame is one a radio with only the relay key can read. Byte 0 is `0x13`, and the first 14 bytes otherwise
mean what they do above. The only type so far is an epoch proof, at exactly 51 bytes:

| Offset | Bytes | Protected by | Meaning |
| --- | --- | --- | --- |
| 14 | 1 | Relay tag | Type: 1, epoch proof |
| 15 | 32 | Relay tag | The proof for the frame's epoch |
| 47 | 4 | Itself | Relay tag, computed as for team frames over everything before it, with the hops bits zero |

Any other type or length is rejected. Anyone can see that this is a proof frame, from its first byte. A radio
announces a proof when its agent asks. Its hops and hop limit are the radio's normal ones.

The frozen vectors, including the proof chain and proof frames, are in `packages/protocol/fixtures/frame-v3.json`.

## Message payloads

Firmware carries a message of 1–1,024 bytes without understanding it, relays it and acknowledges it (D41, D50). It no
longer checks for text or a known envelope, so new message formats need no firmware change. Agents decide what the
bytes mean. The content types themselves are for the core v1 review (Q5).

## Node ID

A node ID is a random 64-bit number the radio picks at its first start and keeps (D78). It says nothing about the
chip, the maker or the Bluetooth address. A radio that already had settings when it was updated keeps its old ID,
which was its chip's own number, until someone asks for a new one ([Radio reset](protocol.md#radio-reset-d78)). Zero
and all ones are not valid.

## Identity and boot counter

The identity is (original sender, boot counter, sequence). The boot counter is saved to flash before the radio can
transmit, and a board that cannot save it sends nothing and reports `frame-keys-unavailable`. It replaces version 1's
16-byte random boot nonce. A board with no saved counter starts from a random value, so erasing storage does not
repeat old message IDs, which a recipient could discard as duplicates. Sender and receiver build a message's ID from
this counter and the sequence. USB shows it zero-padded to the same 32 hex digits as before, so agents see no change.

Frame nonces are the first 8 bytes of HMAC-SHA-256 over a counter, keyed with a 32-byte seed read from the true
entropy source at each boot.

ACK keeps the original sender/destination/boot/sequence and channel, travels toward the original sender, and has no
body. It acknowledges complete destination reassembly/acceptance, not individual fragments, forwarding, USB
submission, or a human reading. Broadcast messages never generate destination ACKs.

## Routing and resource acceptance gates

Use bounded managed flooding with deterministic-testable jitter, duplicate suppression, decreasing hop budget,
queue/reassembly expiry, and bounded retransmission. Destination receipt retention must survive fragment retries
within its advertised dedup horizon. Queue fullness must not produce a false destination ACK. Explicit airtime
scheduling must include original fragments, retries, forwarded traffic, and ACKs. Regional profile selection is
separate from logical channels and wire versions.

A message can pass through up to 7 radios on Fast and 5 on Long range (D89, `hop_limit` in `regional.hpp`). The sender
sets the limit, and a relay follows the one in the frame, up to the 7 that the header has room for. Long range allows
fewer because its frames take so long: over six or more radios, the acknowledgment comes back after the sender has
tried again.

A relay forwards the frame's exact bytes apart from the hop count, so it needs no team key. Duplicate suppression uses
the frame nonce, and forwarding jitter comes from the nonce and node ID. A team radio relays any valid frame of its
team, including channels it has not joined, and delivers only channels in its table. A team radio does not forward a
frame that fails the team tag.

The fixed-buffer codec and serialized Mesh core are implemented and host-tested. Eight outgoing records, nine places
for incoming messages, a list of 64 finished messages, sixteen forwarding slots, marks for the last 1,024 frames and
the newest messages of 64 team senders bound memory. Local boot/sequence high-water suppression protects outgoing
receipt reclamation. Reassembly expires at 20 seconds, and outgoing work at 60 seconds. [Incoming
messages](#incoming-messages) says who gets a place. Saturation drops traffic without false ACKs. Relays decrement
hops and use bounded 10–100 ms jitter. Origins make at most three fragment rounds separated by four seconds, each with
a new nonce. These times are for the Fast preset. Long range uses longer ones
([presets](radio-configuration.md#presets)), such as 180 seconds for outgoing work, and between rounds four seconds
plus eight times the airtime of the last fragment. Within a round, an origin waits
after each fragment so relays can forward it before the next one arrives, since a radio cannot listen while it sends:
2T + 150 ms with a hop limit of 1 and 3T + 250 ms with a hop limit of 2 or more, where T is the fragment's airtime
(about 86 ms for a full fragment on US915_LAB1). Hop limit 0 waits nothing. A 1,024-byte message's round takes about 4
seconds. Transport completion and destination ACK are distinct, including ACK-before-completion and exact-deadline
races.

Deterministic simulations execute this actual C++ core and byte codec for line/hidden-link and triangle topologies,
half-duplex radios with real airtime and collisions, relay-only radios, outsider and relay-key-forgery frames, loss,
duplication, reordering, lost ACK return paths, hop exhaustion, bounded queues, conflicts, and ACK/expiry races. These
are not RF evidence. Physical multi-node qualification remains pending.

### Learned routes

Two people who write to each other privately learn the best route between them (D85). Everything else is passed on by
every radio in reach: Public, private channels, and messages with an open header.

1. **Learn.** With no route, the message goes to everyone with a learn note. Each radio that passes it on remembers
   the mark it heard, and puts its own in.
2. **Answer.** The recipient's radio answers the first copy it hears, and names that copy's mark. The radio with that
   mark joins the route: it keeps the route key, adds one to the count, names the mark it had heard the message from,
   and passes the answer on at once. Other radios pass the answer on unchanged, so it gets through even where the way
   back differs. A radio that is named joins even if it already passed on another copy.
3. **Follow.** Once the answer is back, messages and their ACKs carry a follow note. Only radios that hold the route key
   pass them on. The recipient's radio starts using the route for its own messages after it hears one arrive on it.

- **Best** means the first copy to arrive, which is the fastest way at that moment. A frame heard less than 5 dB above
  the weakest the setting allows never becomes part of a route. The floor is −7.5 dB at spreading factor 7, and 2.5 dB
  less for each step up. A radio whose first copy was that weak uses a better one, if it comes from a radio no farther
  from the sender.
- **Straight there.** If the two hear each other directly, the route has no radios in it, and nobody repeats the message.
  A long message then needs no pause between its pieces.
- **When it fails.** A message tries a route for one round. Without an ACK the route is dropped, and the message gets
  its three ordinary rounds through everyone. That person's messages then go through everyone for 60 seconds. The time
  doubles with each failure in a row, up to 15 minutes.
- **Age.** A route is used for 15 minutes, then learned again. Radios on it keep the key for 20 minutes.
- **Memory.** A radio keeps routes to 16 people, its place on 32 routes of others, and 64 marks to follow back. All of
  it is in RAM, and is forgotten after a restart or a change of the radio's settings.

`messageStatus` tells the app when a message followed a route, and through how many radios
([Messages](protocol.md#typed-payload-draft-v1)).

### Showing the route

A sender can ask which radios its message goes through (D86). `v0.17.0` or newer, because `v0.16.0` had room for three
names, and only for messages that can have
a route.

1. The message has bit 2 set in its note. Radios that pass it on keep the bit and can't add it.
2. The recipient's radio answers with bit 3 set and seven empty places. This holds for the first answer, and for ACKs
   on a route.
3. Each radio that joins the route, or passes the ACK on along it, fills the next empty place with its name for this ACK.
4. The sender's radio turns the order round and gives the names and their key to the app, which looks for radios that fit.

- **Path key.** HMAC-SHA-256 over `reaper-v3 route path` and the frame nonce of the ACK, keyed with the route key.
- **Name.** The first 3 bytes of HMAC-SHA-256 over the radio's 8-byte ID, little-endian, keyed with the path key. 0 is
  written as 1.
- **Which way it is.** For the message that finds the route, it is the way that message went. For one that follows a
  route, it is the way the ACK came back over the same radios.
- **When there is none.** Where a link is too weak for a route, a route failed, or the answer got back some other way,
  the route stays unknown. The message still counts as delivered.
- **A wrong name.** Among 100 known radios, a stranger's mark fits one of them by chance about once in 170,000.

#### What a route gives away

No note names a radio or a person, and a route covers only messages whose header is already hidden. What is left:

- **To anyone listening:** the first byte and length show that a frame is a private message or its ACK. Comparing the
  copies that different radios send shows whether it is learning or following a route, and which radios are sending.
- **To someone with the relay key,** which in Open mode is everyone: hearing an answer gives them the route key. Until
  the route is replaced, at most 15 minutes later, they can tell that later messages belong to the same pair, and
  which radios nearby carry them. They can't tell who the two are, or what is written.
- **When the sender asks for the route:** the ACK is 21 bytes longer, which anyone can see. Someone with the relay key
  who heard the answer can work out the path key, and test the IDs they know against the names. So they learn that a
  radio they know passed on this message. The two people never sign. With few radios around, ruling out the ones that
  did can help to guess who they are.
- **Disturbing it.** In Open mode anyone can change a note or make a radio join a route that leads nowhere. That costs
  one round, and then the message goes through everyone. They can also sign with the name of any radio they know, so a
  shown route is a hint.

#### What has been tested

The C++ core and codec run in a simulation of half-duplex radios with real airtime, a channel check and collisions
(`firmware/tests/route_test.cpp`). In networks of 40 radios in random places, with ten pairs writing in turn:

| Setting | Messages | Arrived, routes off | Arrived, routes on | Time each, off and on | Time on air, off and on |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fast, 8 networks | 640 | 629 | 639 | 1.4 s, 0.7 s | 1,905 s, 711 s |
| Long range, 6 networks | 240 | 225 | 229 | 9.4 s, 8.1 s | 9,145 s, 7,257 s |

On Long range only 71 of 240 messages followed a route. Its frames are so long that the answers which make a route
often collide in a network this full. In a network like the Fast ones, where every message asked, 99 of 116 that
arrived showed their route. Each was a way that those radios could have taken.

In a single row of radios with no losses, every message of up to 160 bytes was confirmed over 7 radios on Fast and 5 on
Long range. When each link lost 5% of its frames, 86% were confirmed on Fast and 91% on Long range. Up to 4% never
arrived, and the rest arrived without the sender hearing back.

These are simulations, not radio evidence. Between real radios, only a straight route on a desk has been used, never
one through a relay ([Status](../overview/status.md)).

### Recorded frames

Anyone can record a frame and send it again, without any key. A radio refuses it in two ways:

- **The same frame.** It remembers part of the nonce of the last 1,024 frames it took in or passed on. A frame it
  knows is not delivered, acknowledged or passed on again. A sender's own repeats are new frames with new nonces, so
  they are not affected. This works on relay-only radios and in Open mode too.
- **An old message, on a team or in a hidden packet.** For the last 64 senders heard, it keeps the boot counter, the
  highest sequence and which of the last 64 messages it has finished. It refuses a finished message, one 64 or more
  behind the highest, and one from an earlier boot counter. A counter more than 1,048,576 lower counts as a new start,
  because a radio that was erased begins again at a random count.

In Open mode anyone can write any sender, boot counter and sequence in an open header, so numbers are not used there.
A forged high number would shut the real sender out. For a [hidden packet](#hidden-packets) they are used in every
mode, and counted apart for each channel and person, because only someone with the address key can write them.

These lists are in RAM. After a restart a radio can accept a recording once more until it has heard the sender again,
and agents drop repeats by their ID. A radio also can't tell that a message it never heard, less than 64 behind the
newest, is late rather than recorded. Recordings stop working for team radios once the epoch before the current one
has passed.

### Incoming messages

A message holds a place only until it is complete and the board has put it in its inbox. After that the radio keeps
its identity, destination, channel and length for 120 seconds, not its text. A repeat in that time is not delivered
again, and a direct one is acknowledged again. A repeat whose destination, channel or length differs is dropped. One
with only different text can't be told apart, so it counts as a repeat. The list holds 64 messages. When it is full
the oldest is forgotten, so it never keeps a new message out. If a forgotten message arrives again, it goes to the
inbox again and agents drop it by its ID.

One of the nine places is only for messages of one fragment (up to 160 bytes), so long messages can't keep short ones
out. When the other eight are taken, a new message gets the first of these that applies:

1. The place of a message spoiled by a conflicting fragment.
2. The most stalled message of the sender holding the most places, if the new message's sender would still hold fewer.
3. The most stalled message, once it has had no new fragment for 5 seconds on Fast or 20 seconds on Long range.

Otherwise the new message waits for its sender's next round. A message for everyone is relayed whether or not it got a
place. In Open mode a sender can invent other senders' IDs, so it can still delay other long messages this way, for as
long as it keeps sending.

## Control frames

Beacon (3), discovery request (4) and presence reply (5) use channel 0 and one fragment. Their hops and hop limit are
both zero, so nothing relays them, and their name and position are under the team key. A radio sends beacons and
replies only while an agent is attached: a trusted Bluetooth connection is up, or USB traffic arrived within the last
8 seconds. After an agent attaches, the first beacon waits one configured interval.

The payload is control version 1, name byte length and UTF-8 label bytes (0–64). A presence reply appends the
requester's boot counter and sequence, 4 bytes each. Version 2 is used for beacons and presence replies only when
fixed-position sharing is enabled, and appends source (1 byte), offset latitude, offset longitude and fixed age
(always 0), 4 bytes each, for a maximum payload of 87 bytes. Reject invalid ranges, unsupported sources, nonzero fixed
age, malformed lengths and version 2 requests. Manual requests always stay version 1.

**Version 3** is a presence reply from a repeater (D92). It has the version 1 layout, and the number itself says that the
sender is a repeater. Beacons and requests never use it. Firmware older than `v0.20.0` drops it as an unknown version, so
it does not list a repeater on `v0.20.0` at all. Newer firmware lists an older repeater, without knowing what it is.

In Open mode, location in these frames is readable by anyone and unauthenticated. Privacy/source/coordinate changes
cancel queued/selected controls before subsequent TX; prior emitted RF cannot be recalled. Exact fields/bounds are in
protocol.md and tests in discovery/mesh-service targets.

## Link tests

A link test (6) and its answer (7) measure one direct link (D66). Both use channel 0 and one fragment,
with hops and hop limit zero, so nothing relays them. Their bodies are under the same key as other
control frames. A radio drops any other shape.

| Frame | Body | Total |
| --- | --- | ---: |
| Link test (6) | version 1, or 2 to ask how a repeater is | 59 bytes, or 65 hidden |
| Link test answer (7) | version 1; the tester's boot counter and sequence, 4 bytes each; RSSI and SNR of the test as this radio heard it, 1 byte each; whole seconds until this radio can answer again, 1 byte | 70 bytes, or 65 hidden |
| Repeater's answer (7) | version 2; the same; battery percent (255 if unknown) and voltage in 20 mV (0 if unknown), 1 byte each; seconds running and frames passed on since it started, 4 bytes each | 80 bytes |

RSSI is dBm + 200 and SNR is quarter-decibels + 128, as over [USB](protocol.md#link-tests-d66).

- **Who gets an answer.** A board in Mesh mode answers, with or without an agent attached, when the tester is on its
  team, or is someone whose address key it holds. In Open mode it answers a stranger only while replying to
  discovery is on, so a board that keeps quiet can't be found by testing for it (D77). It answers the way it was
  asked: a hidden test gets a hidden answer. The answer says nothing beyond that the board is in range and how it
  heard the test.
- **Repeaters.** Version 2 (D90) always goes in the open, because a repeater that restarted holds nobody's address key.
  Only a repeater answers with version 2. Another radio on `v0.18.0` answers with version 1, and an older one drops it.
  A team relay has no team key, so it can't read or answer a test.
- **Limits.** A board answers each tester at most once per test interval, tracks eight testers, and
  answers only when its airtime budget has room for the answer and a full frame after it (with Boost,
  for the answer alone). It drops a test it cannot answer soon.
- **Nothing is repeated.** The tester waits for one answer, about 1.4 seconds on Fast and 3.2 on Long
  range, then reports the test as lost. A radio change cancels a test and an owed answer.

## Public with other networks

This is the technical detail. To use it, see the [guide](../guides/meshtastic-and-meshcore.md).

A Heltec V4 with `otherNetworks` on shares its radio between three networks (D75). It works only on Long range in
Open mode. The frames above do not change, and the other networks' frames use those projects' own formats.

| | Reaper Mesh, Long range | Meshtastic, Long Fast | MeshCore, USA/Canada |
| --- | ---: | ---: | ---: |
| Frequency | 915.000 MHz | 906.875 MHz | 910.525 MHz |
| Bandwidth | 500 kHz | 250 kHz | 62.5 kHz |
| Spreading factor | 11 | 11 | 7 |
| Preamble | 24 symbols | 16 symbols | 32 symbols |
| Sync word | 0x52 | 0x2B | 0x12 |

- **Listening.** The radio checks for LoRa activity on each network in turn and starts receiving when it finds some.
  A round takes about 50 ms, which is less than each network's preamble. If no message follows, it moves on.
- **Sending.** A Public message goes out on Reaper Mesh first, then once on each other network. All of it counts
  against the same airtime budget. The radio listens before each one, and gives up on one after 60 seconds.
- **Names.** The device's name goes with each message. MeshCore carries it in the text. On Meshtastic it is a separate
  frame, sent before a message at most every three hours, so a receiver that missed it shows a number instead.
- **Length.** MeshCore holds 160 bytes with the name. The apps limit Public to that while the switch is on, and a
  longer text from another board is shortened and ends in "…".
- **Not passed on.** A board does not relay these messages, to Reaper boards or on their own networks.
- **Keys.** Both networks publish the key of their default channel, so nothing sent there is private.

Both projects can change their defaults. The values were checked on December 30, 2026.
