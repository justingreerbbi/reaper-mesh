# Rotation and rekey design (D50 step 2)

Status: **Confirmed** by the owner on November 5, 2026
([D52](decisions.md#d52-rotation-and-rekey-design)). Rotation (2a) is built, and rekey and relay
status (2b) are not. [Status](../overview/status.md) says what has been verified. The
[radio protocol](../reference/radio-protocol.md#epochs) and the
[USB protocol](../reference/protocol.md#radio-network-d50) are the contract for what is built. This
design has had no independent security review. Sizes and airtime for 2b are calculated, and airtime
has not been measured.

**What changed while building 2a:**

- **`networkAdvance` replaced `networkSend`.** The radio builds the proof frame itself, from an epoch
  and a proof. USB hex fields hold 32 bytes, too few for a frame, and this way no agent can put
  arbitrary bytes on air. Rekey frames in 2b need their own way through.
- **A proof carries the team key with it.** A proof is authentic, so a member radio moves its team
  chain forward too, and the agent has nothing else to send.
- **Agents keep only the current chains.** A radio can always be moved forward, so nothing needs the
  previous ones.
- **Agents recognize a team by proof, not fingerprint.** A chain can't go backward, so an agent can't
  compute the fingerprint of a radio that is behind it. It can compute any proof.
- **The derivation budget counts hashes.** It allows 1,024, refilling at 64 a second, with walks of up
  to 4 free. A full walk measured about 260 ms on the Heltec and 560 ms on the T-Beam, so it isn't split
  across service passes for now. Anyone can spend this budget with junk frames, which delays a radio
  catching up from a long way behind. It doesn't affect one that is up to date.
- **The serial interrupt stays on during flash writes.** Radios now write to flash at moments no agent
  chose, and this was losing serial sessions.
- **`teamLoad` still compares generations.** Nothing separates relay and team generations until 2b.
- **Older teams are dropped.** A team saved before this format is removed on load, with a notice, so
  it can't lock a browser's channel keys away. This is the one compatibility step here.

This fills in step 2 of the [security architecture](security-architecture.md#delivery-order): the
relay key ratchet, rekeying and relay status. It builds on the
[key layers](security-architecture.md#the-core-decision) and
[rotation model](security-architecture.md#rotation-two-separate-mechanisms) there.

## Summary

| Problem | Decision |
| --- | --- |
| Under D50's original rule, "highest authenticated epoch wins", a stolen relay key can walk relays forward until they can no longer hear the team | Relays forward any valid frame in a window, but erase old keys only when they hear an **epoch proof**, which a relay key cannot produce |
| Relays cannot read a rekey or a status request, because a frame's kind is encrypted under the team key | Add a **network frame**, marked by a flag bit in the existing header, which relays can read |
| A radio's device key exists only in the browser that filled it (D51), so no one agent can reach every radio | Until step 4, an agent rekeys the radios it filled and the portal says plainly which others need the new team code by hand |
| The frame's epoch is shared by the relay and team chains, so the relay ratchet cannot ship alone | The team chain ratchets in the same work, which needs firmware |

Firmware stays small: it gains one hash check, one new frame layout, a small key cache and a new USB
command for each slice. It still has no clock and does no public-key cryptography.

## The stranded relay problem

A relay can check only the relay tag. The relay chain is a forward ratchet, so anyone holding today's
relay key can compute every future one and produce frames that pass that check. This is what D50's
original rule would do with such a thief:

1. The thief sends a frame tagged for an epoch far ahead, inside the look-ahead bound.
2. Relays in range follow it and erase older keys. Repeating this walks them any distance.
3. Team radios refuse to follow, because the frame fails the team tag.
4. Relays now reject every honest frame as too old, and they cannot go back. The mesh has silently
   split, until the team rekeys or visits each relay.

D50 counted this thief's cost as injected junk that relays forward. Under that rule, the ratchet
would have added a one-frame way to take the relays away from the team.

The options:

| Option | Result with a stolen relay key | Cost |
| --- | --- | --- |
| Follow the highest valid tag (D50 as first written) | Relays stranded until rekey or a visit | None |
| Members chase the relays upward | No split, but with a look-ahead of 1,024 the 16-bit epoch runs out after 64 frames, about 2 seconds of airtime. Every radio stops until a rekey | None |
| Never erase on unattended relays | No split, but anyone with no keys at all can replay old frames through relays indefinitely | None |
| **Epoch proof (chosen)** | Forwarded junk only, which is the limit D50 already accepts | 32 bytes of flash, one 51-byte frame per epoch |

**Keeping a relay chain longer costs little.** A relay key reveals no traffic, so what erasing it
buys is an end to replays. A relay whose floor lags can therefore be
tolerated, as long as it never stops forwarding honest traffic. That is what makes this design safe
when a proof is missed.

## Epochs

### The epoch proof

When a generation is created, an agent picks a random 32-byte seed and builds a one-way chain, the
same idea as S/KEY one-time passwords. The last value is released first:

```text
P(start + 4095) = seed
P(e - 1)        = HMAC-SHA-256(key = P(e), "reaper-v3 epoch proof")
```

Radios receive `P(start)` at fill. Revealing `P(e)` proves that someone holding the seed has started
epoch `e`. Agents hold the seed and radios never do, so a stolen radio holds no proof it has not
already heard. Replaying an old proof does nothing, because it can only move a radio to an epoch that
has already begun. This reuses the existing HMAC primitive.

Team radios and relays verify a proof by hashing it forward until it reaches the proof they hold.

### What each radio keeps

| Item | Where | Meaning |
| --- | --- | --- |
| Proven epoch and its proof | Flash | The newest epoch this radio has seen proven |
| Floor, and the relay chain at the floor | Flash | One epoch below the proven epoch, or the generation's start, so the previous epoch still works |
| Team chain, its epoch and the previous frame key | Memory, member radios only | What this radio sends and reads with |
| Derived relay keys for up to four epochs | Memory | The floor and proven epoch stay pinned, and two slots hold recently valid epochs |

### Rules

1. **Forwarding.** A frame at epoch `E` passes if `floor ≤ E ≤ floor + 1024` and its relay
   tag is valid for `E`. (Since D77 there is no hint, and the epoch is covered so only the team's radios can read it.) Passing changes no stored state, so forwarding never depends on hearing a
   proof.
2. **Erasing.** Only a verified proof moves the floor. The new record goes to flash through the
   existing two-sector write, and older chains are gone from then on.
3. **Member radios.** A valid team tag at a newer epoch moves the sending epoch up, as D50 says, and
   the older frame key is wiped. A relay key alone cannot do this. A stolen team key could, but the
   agent can reload the right epoch, and that loss needs a rekey anyway.
4. **Look-ahead cost.** Reaching an uncached epoch means hashing forward from the nearest cached one.
   A budget of hashes bounds this, and the frame is dropped when it runs out. An honest sender that
   loses a frame this way recovers through its normal retries. A long walk holds up the main loop for
   its whole length, as measured above.
5. **Out of reach.** A radio that was off for more than 1,024 epochs can no longer verify the team
   and needs an in-person fill. The portal must show this as locked out.

### Advancing

Agents decide when, and firmware never does.

1. An agent checks its schedule. If at least one interval has passed since the last advance it made
   or heard, it ratchets its copies of both chains.
2. It saves them, erasing the older ones, then sends `networkAdvance` with the new epoch and its
   proof. The radio checks it, moves, and announces the proof over the air.
3. Other radios hear the proof, verify it, forward it and report the new epoch. Their agents derive
   forward and erase their older chains.

Every agent computes the same chain, so two agents advancing together cannot fork the team. A wrong
clock can cause at most one early advance per portal session, because an agent moves one step at a
time on its own schedule. Agents warn if the network runs more than two intervals ahead of their
schedule, since that suggests a misbehaving member or a stolen team key.

With no agents online, nothing advances. That is harmless to delivery, but it means the key's age
rises while a team is idle, and the portal should say how old the current key is.

### Size limits

| Interval | 4,096-epoch proof chain lasts | A relay can be off for up to 1,024 epochs |
| --- | --- | --- |
| 24 hours (default) | 11.2 years | 2.8 years |
| 6 hours | 2.8 years | 8.4 months |
| 1 hour | 5.6 months | 6 weeks |

The chain running out needs a rekey. The portal warns well before that.

## Network frames

Today, a relay cannot tell what a frame is, and D50 wants to keep that for team traffic. Rekey and
status have to reach a radio with no team key, so they need their own layout.

Bit 4 of byte 0 marks a **network frame**, so the byte reads `0x12`. That bit is reserved today and
must be zero, and the first 14 bytes keep their meaning. The bytes after them are:

| Offset | Bytes | Meaning |
| --- | --- | --- |
| 14 | 1 | Type: 1 epoch proof, 2 to a radio, 3 from a radio |
| 15 | N | Body |
| 15+N | 4 | Relay tag, computed as for team frames |

| Type | Body | Total | Airtime at `US915_LAB1` |
| --- | --- | --- | --- |
| Epoch proof | The 32-byte proof for the frame's epoch | 51 bytes | About 26 ms |
| Rekey, to a radio | Selector and sealed wrap: generation, start epoch, relay chain and starting proof | 100 bytes | About 44 ms |
| Status request, to a radio | Selector and sealed challenge | About 36 bytes | About 20 ms |
| Status or confirmation, from a radio | Selector and sealed status | About 60 bytes | About 28 ms |

**Addressing.** A selector is the first 4 bytes of HMAC-SHA-256 keyed with the device key, over a
label and the frame's epoch. It changes each epoch, so outsiders cannot follow one radio across
epochs. A radio checks its own selector, and one wrong match just fails decryption. A radio that
matches consumes the frame, and every other radio forwards it under the normal hop rules.

**Sealing.** Bodies use AES-256-CCM with an 8-byte tag and the same nonce layout as team frames. Keys
come from the device key, with separate labels for each direction, so the two directions never share
a key and nonce. The issuer's radio needs no other radio's key, because the agent seals each frame
and even computes the relay tag.

**Replay.** A rekey is safe to replay: a generation at or below the active one is ignored, and an
identical pending one changes nothing and spends no flash. A status request carries a challenge that
the reply repeats, and replies are limited to one every 30 seconds, so replaying one costs little
airtime.

**What an observer learns.** The flag is visible, so anyone can see that network frames exist, and
roughly when epochs advance and a rekey runs. No identities, keys or team traffic are exposed.

## Rekey

This replaces the relay chain and the proof chain, for a lost radio or a chain near its end.

| Stage | What happens | What the portal shows |
| --- | --- | --- |
| Distribute | The agent creates generation G+1 with a new relay chain and proof seed. It sends one wrap per radio, paced about every 5 seconds. The radio stores it as pending and keeps using the old keys | Queued, then sent, per radio |
| Confirm | Each radio replies with its pending generation and fingerprint. A lost reply is settled by asking again or resending the same wrap | Confirmed or unknown. Radios that would be stranded are named before the operator can continue |
| Switch | The operator approves. The agent sends a proof frame under the new generation, which only a holder of the new chain can tag | Switching |
| Retire | A radio holding that pending generation promotes it on hearing any valid frame under it, and erases the old chain in the same flash write | Done, or locked out |

- **One wrap per frame.** An earlier estimate fitted 17 wraps in one maximum-size message. Relays do
  not reassemble messages, and losing one fragment would lose everyone's wrap, so a wrap is one
  frame with no fragments.
- **No retry after the switch.** Promoted radios reject the old generation, so a radio that missed
  the wrap can no longer be reached over the air and needs an in-person fill. That is why Confirm
  comes first and the operator approves the switch.
- **Authentication.** A relay wrap is authenticated by the device key, since firmware verifies no
  signatures. Signatures apply to the team and channel keys that agents handle from step 4.
- **Airtime.** Sixteen radios take about 80 seconds at that pace. Each radio spends about 44 ms
  forwarding each wrap and about 28 ms on each reply, which a 1% budget with its one-second burst can
  carry. These are calculations. Collisions during a flood are unknown until a third board exists.
- **Competing rekeys.** A higher generation replaces a lower pending one. Deputies arrive in step 4
  and use the same rule.

### What a rekey does not do

**It locks out a radio, not a person.** A removed radio can no longer get frames relayed or tagged.
Whoever holds the team key can still read team headers from what they receive directly, and
replacing that key needs the identity keys in step 4. The portal must call this action **Replace
relay key**, and D51 still applies to people: removing someone means creating a new team until
step 4 ships.

### Who can rekey before step 4

A device key is created by the browser that fills a radio, and it is not in the team code, so a
browser can reach only the radios it filled. There is also no way yet to send the new relay chain to
another person's agent.

Until step 4:

- An agent wraps the radios it filled, and lists the team's other radios as **Not reachable from this
  browser** if it has any record of them.
- A new team code carries the new generation to other members. They scan it, then fill their own
  radios over USB or in a button window, and the design treats those radios as locked out until then.
- A team that wants one person to manage everything has that person fill every radio, which already
  matches the D50 authority model.

## Relay status

The issuer sends a status request to one radio, and it replies with its generation, floor, proven
epoch, pending generation and fingerprint, boot counter and uptime. Nothing else is sent, and a relay
never reports on its own. The issuer's radio cannot decrypt replies, so it holds up to eight
unconsumed "from a radio" frames for its agent, for 60 seconds after that agent last sent one. No
other radio stores them.

## Changes to contracts

The owner approved these breaking changes under D42 (D52), and they take effect as each slice ships.
Both boards will need a reflash and a new fill.

| Contract | Change |
| --- | --- |
| Radio frames | Bit 4 of byte 0 allows the network frame layout. Team frames are unchanged |
| Radio behavior | Frames outside the radio's own epoch are accepted within the window, which removes the "keys do not rotate yet" rule |
| `networkFill` | Adds the 32-byte proof for its epoch |
| `networkStatus` | Adds the proven epoch, and the pending generation and fingerprint. `epoch` becomes the sending epoch on a member radio and the floor on a relay |
| `teamLoad` | Accepts any epoch from the floor to 1,024 above it. A lower one gets `mismatch`, and the agent derives forward and tries again. In 2b it stops comparing generations, because relay and team generations separate there |
| `networkAdvance` (new, 2a) | Carries an epoch and proof from an admitted session. It needs no physical access, because automatic rotation has to work over Bluetooth |
| Sending rekey frames (new, 2b) | Not yet designed in detail. It needs a way past the 32-byte USB hex field |
| `networkFrames` (new, 2b) | Reads the frames held for this agent, one per call |
| Key storage | Record version 2, 114 bytes, adding the proven epoch and its proof. 2b adds the pending generation, for about 182 bytes. It fits the 4 KiB sectors, at about one erase per sector per epoch |
| Team code | `RMTEAM2` adds the proof seed, generation start and interval. Codes carry the chains at the current epoch, so a joiner cannot read older recordings, and a code scanned later just derives forward |
| Shared code | Chain, proof and frame sealing move to `packages/agent-core` with frozen vectors, so the mobile app stays compatible (D48) |

Fixtures change deliberately, with new frame and fill vectors, never silently. Open mode is unchanged:
it stays at epoch 0 and rejects network frames.

## The portal

The owner tests through the portal, so a feature that only works through a tool does not count as
delivered. This work is an exception to the pause on portal features (D52). All of it goes on the
existing Radio network page, and agents limit the rotation interval to between 6 hours and 7 days:

- Key age, the next automatic rotation, and a **Rotate now** button.
- A warning when the network runs ahead of this browser's schedule, or the proof chain is near its end.
- **Check relays**, showing each radio this browser filled, with honest states: confirmed, no reply
  or locked out. A missing reply never means a relay is gone.
- **Replace relay key**, following the table above, naming every radio that would be stranded and
  every radio this browser cannot reach.

## Delivery

Each slice works by itself, and core v1 waits for both. 2a comes before the three-node relay test, so
that test covers epoch changes. 2b comes after qualification.

| Slice | Work | Done when |
| --- | --- | --- |
| 2a Epochs | Flag bit and proof frame, epoch window, key cache, team chain ratchet, `networkAdvance`, record version 2, `RMTEAM2`, portal rotation and key age | Two boards rotate through the portal. A board that was off catches up alone. Separated boards converge. A board holding only the relay key cannot move another board's floor |
| 2b Rekey and status | Addressed frames, pending keys and promotion, `networkFrames`, portal **Check relays** and **Replace relay key** | A board left out of a rekey is locked out and the portal says so beforehand. A power cut during promotion leaves one usable key. Status works in both directions |

### Tests to add

Host tests use the existing deterministic fault approach.

- **Thief with a relay key.** Far-future frames, repeated walks, and junk proofs never move a floor,
  never strand honest traffic and spend only the bounded derivation budget.
- **Outsider.** Forged, replayed and tampered proofs and network frames do nothing.
- **Epoch boundaries.** Traffic across an advance, with lost, duplicated, delayed and reordered
  proofs, plus two agents advancing at once.
- **Lost proofs.** A relay that misses every proof keeps forwarding up to the bound, then reports
  locked out.
- **Power cuts.** At every step of a floor change and a promotion. Old keys are gone afterward.
- **Rekey.** Lost wraps and replies, repeated wraps, an abandoned generation, a higher generation
  arriving late, and a replay after promotion.
- **Reboots.** A member radio rebooting across an advance, then reloaded by its agent.
- **Vectors.** Frozen proof chain, selector and network frame vectors, shared with the mobile app.

### What hardware can show

| Check | Boards needed |
| --- | --- |
| Rotation, catch-up, convergence, lockout, power cut during a key write, derivation time on both chips | Two |
| A relay-key thief over the air. Firmware won't send a frame it can't verify, so this needs a test build; the host tests cover the logic | Two, with a test build |
| Forwarding across an epoch change, a rekey through a relay, airtime and collisions during a flood | Three |

## Owner decisions

The owner accepted all five recommendations on November 5.

| # | Decision | Confirmed choice |
| --- | --- | --- |
| 1 | How relays follow epochs | Epoch proofs, in place of "highest authenticated epoch wins" |
| 2 | Rekey reach before step 4 | Only the radios the issuing browser filled, with the action called **Replace relay key** |
| 3 | When to build | 2a before the three-node relay test, and 2b after qualification |
| 4 | Portal work | An exception to the pause on portal features |
| 5 | Rotation interval | Between 6 hours and 7 days, because shorter intervals shrink how long a relay can stay off |
