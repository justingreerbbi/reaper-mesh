import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ASKS_PER_HOUR,
  MAX_REPLIES_PER_CONTACT_HOUR,
  MAX_REPLIES_PER_HOUR,
  MAX_SEEN,
  MAX_WAITING,
} from '../../packages/agent-core/private-messages.ts';
import { noiseSeal } from '../../packages/agent-core/noise.ts';
import {
  bytesToHex,
  hexToBytes,
  joinBytes,
  keyFrame,
  MAX_PRIVATE_TEXT_BYTES,
  privatePrologue,
  sealedHeader,
  unreadableFrame,
} from '../../packages/protocol/private-message.ts';
import { sodiumPrimitives } from '../../agents/web/private-crypto.ts';
import { Air, ALICE, BOB, MALLORY, meet, Person } from './private-people.ts';

const HOUR = 3_600_000;
const newKey = () => {
  const secret = sodiumPrimitives.random(32);
  return { secret, publicKey: bytesToHex(sodiumPrimitives.publicKey(secret)) };
};
const keyIdOf = (publicKey: string) =>
  bytesToHex(
    sodiumPrimitives.hash(
      joinBytes(new TextEncoder().encode('Reaper Mesh key ID'), hexToBytes(publicKey)),
    ),
  ).slice(0, 8);

test('a first message swaps keys, arrives private and is confirmed by the other app', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'North gate at nine');
  assert.equal(alice.engine.waiting(ALICE).length, 1);
  assert.equal(alice.engine.contact(ALICE, BOB).state, 'waiting');
  air.run();
  assert.deepEqual(air.kinds(), ['keyRequest', 'keyAnswer', 'message', 'receipt']);
  assert.ok(air.log.every(row => row.to !== 'broadcast'));
  assert.deepEqual(bob.texts(), ['North gate at nine']);
  assert.deepEqual(alice.engine.waiting(ALICE), []);
  assert.deepEqual(alice.results(), ['delivered']);
  assert.equal(alice.engine.contact(ALICE, BOB).state, 'ready');
  assert.equal(alice.engine.contact(ALICE, BOB).verified, false);
  // The request carried Alice's key, so an answer needs no swap of its own.
  bob.say(ALICE, 'Received');
  air.run();
  assert.deepEqual(air.kinds().slice(4), ['message', 'receipt']);
  assert.deepEqual(alice.texts(), ['Received']);
  // Key traffic and receipts leave nothing behind that could show as a message.
  assert.equal(alice.received.length, 1);
  assert.equal(bob.received.length, 1);
  assert.equal(alice.uploads.length, 1);
});

test('nothing about a private message is readable on the air', () => {
  const { air, alice } = meet();
  alice.say(BOB, 'North gate');
  air.run();
  const text = bytesToHex(new TextEncoder().encode('North gate'));
  assert.ok(air.log.every(row => !row.hex.includes(text) && row.hex.startsWith('524d4503')));
});

test('a message waits through a restart and a disconnect, then goes once', () => {
  const { air, alice, bob } = meet();
  bob.open = false;
  alice.say(BOB, 'Are you there?');
  air.run();
  assert.deepEqual(air.kinds(), ['keyRequest']);
  alice.restart();
  alice.open = false;
  air.run(HOUR);
  alice.open = bob.open = true;
  assert.equal(alice.engine.waiting(ALICE)[0].text, 'Are you there?');
  air.run(60_000);
  assert.deepEqual(bob.texts(), ['Are you there?']);
  assert.equal(air.kinds(ALICE).filter(kind => kind === 'message').length, 1);
});

test('a waiting message can be cancelled, which also stops asking', () => {
  const { air, alice, bob } = meet();
  bob.on = false;
  const id = alice.say(BOB, 'Never mind');
  air.run();
  alice.engine.cancel(id);
  assert.deepEqual(alice.engine.waiting(ALICE), []);
  bob.on = true;
  air.run(24 * HOUR, 60_000);
  assert.deepEqual(air.kinds(), ['keyRequest']);
  assert.deepEqual(bob.received, []);
});

test('requests stop after a few tries, and another message asks once more', () => {
  const { air, alice, bob } = meet();
  bob.on = false;
  assert.equal(alice.engine.contact(ALICE, BOB).askedAt, undefined);
  const began = air.now;
  alice.say(BOB, 'One');
  air.run(72 * HOUR, 60_000);
  assert.equal(air.kinds().length, 4);
  const contact = alice.engine.contact(ALICE, BOB);
  assert.equal(contact.asking, false);
  // The last of them went out about 7 hours and 10 minutes after the first.
  assert.equal(Math.round((contact.askedAt! - began) / (10 * 60_000)), 43);
  alice.say(BOB, 'Two');
  air.run(5000);
  assert.equal(air.kinds().length, 5);
  // Writing again at once doesn't send another.
  alice.say(BOB, 'Three');
  air.run(5000);
  assert.equal(air.kinds().length, 5);
  bob.on = true;
  alice.engine.askAgain(ALICE, BOB);
  air.run(HOUR);
  assert.deepEqual(bob.texts(), ['One', 'Two', 'Three']);
});

test('many people without keys share one allowance of requests', () => {
  const { air, alice } = meet();
  for (let i = 0; i < 40; i++) alice.say(`node-${i.toString(16).padStart(16, '0')}`, 'Hello');
  air.run(HOUR - 60_000, 1000);
  assert.equal(air.kinds().length, MAX_ASKS_PER_HOUR);
});

test('a flood of key requests can not use up the air', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'Hello');
  air.run();
  const before = air.log.length;
  for (let i = 0; i < 300; i++) {
    air.deliver(
      `node-${(i + 16).toString(16).padStart(16, '0')}`,
      BOB,
      bytesToHex(keyFrame('keyRequest', newKey().publicKey)),
    );
    air.run(1000);
  }
  assert.ok(air.log.length - before <= MAX_REPLIES_PER_HOUR);
  // Someone already known still gets an answer, from an allowance of their own.
  const known = bytesToHex(keyFrame('keyRequest', alice.engine.contactCode(ALICE).publicKey));
  for (let i = 0; i < 100; i++) {
    air.deliver(ALICE, BOB, known);
    air.run(10_000);
  }
  const answers = air.log.slice(before).filter(row => row.to === ALICE).length;
  assert.ok(answers >= 1 && answers <= MAX_REPLIES_PER_CONTACT_HOUR);
  // A flood that has ended leaves nothing queued up behind it.
  const after = air.log.length;
  air.run(3 * HOUR, 60_000);
  assert.equal(air.log.length, after);
  assert.equal(bob.engine.contact(BOB, ALICE).state, 'ready');
});

test('a replayed message is refused, after a restart too, and gets no receipt', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'Go');
  air.run();
  const sealed = air.log.find(row => row.from === ALICE && row.hex.startsWith('524d450301'))!.hex;
  const receipts = () => air.kinds(BOB).filter(kind => kind === 'receipt').length;
  assert.equal(receipts(), 1);
  air.deliver(ALICE, BOB, sealed);
  air.run();
  bob.restart();
  air.deliver(ALICE, BOB, sealed);
  air.run();
  assert.deepEqual(
    bob.read().map(row => row.state),
    ['decrypted', 'replay', 'replay'],
  );
  assert.equal(receipts(), 1);
  // A replayed receipt changes nothing either.
  const receipt = air.log.find(row => row.from === BOB && row.hex.startsWith('524d450302'))!.hex;
  air.deliver(BOB, ALICE, receipt);
  air.run();
  assert.deepEqual(alice.results(), ['delivered']);
});

test('a contact sending a great deal only pushes out records of their own', () => {
  const { air, alice, bob } = meet();
  const carol = new Person(air, MALLORY);
  carol.say(BOB, 'Only once');
  air.run();
  const kept = air.log.find(row => row.from === MALLORY && row.hex.startsWith('524d450301'))!.hex;
  // Straight to storage: thousands of real messages would take minutes.
  const traffic = bob.store.read('traffic') as { seen: Record<string, [string, string][]> };
  traffic.seen[`${BOB}|${ALICE}`] = Array.from({ length: MAX_SEEN }, (_, i) => [
    i.toString(16).padStart(32, '0'),
    'x',
  ]);
  bob.store.write('traffic', traffic);
  bob.restart();
  alice.say(BOB, 'Another');
  air.run();
  air.deliver(MALLORY, BOB, kept);
  air.run();
  assert.equal(bob.read().at(-1)!.state, 'replay');
  const saved = bob.store.read('traffic') as { seen: Record<string, unknown[]> };
  assert.equal(Object.values(saved.seen).flat().length, MAX_SEEN);
});

test('a message for someone else, from someone else or changed on the way is not shown', () => {
  const { air, alice, bob } = meet();
  const mallory = new Person(air, MALLORY);
  alice.say(BOB, 'For Bob');
  mallory.say(BOB, 'Hello');
  mallory.say(ALICE, 'Hello');
  air.run();
  const sealed = air.log.find(row => row.from === ALICE && row.hex.startsWith('524d450301'))!.hex;
  air.deliver(ALICE, MALLORY, sealed);
  air.deliver(MALLORY, BOB, sealed);
  air.deliver(ALICE, BOB, sealed.slice(0, -2) + (sealed.endsWith('00') ? '01' : '00'));
  air.deliver(ALICE, BOB, sealed, 7);
  air.run(2000);
  assert.equal(mallory.read().at(-1)!.state, 'other-key');
  assert.deepEqual(
    bob.read().map(row => row.state),
    ['decrypted', 'decrypted', 'changed-key', 'invalid', 'invalid'],
  );
});

test('a forged key request can not replace a known key or stop messages to it', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'Hello');
  air.run();
  const forged = newKey();
  air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', forged.publicKey)));
  air.run();
  assert.equal(alice.engine.contact(ALICE, BOB).state, 'ready');
  assert.ok(alice.engine.contact(ALICE, BOB).newKey);
  alice.say(BOB, 'Secret');
  air.run();
  assert.deepEqual(bob.texts(), ['Hello', 'Secret'], 'it goes to the key that is known');
  // What the forger seals with it stays hidden.
  const me = alice.engine.contactCode(ALICE).publicKey;
  const header = sealedHeader('message', keyIdOf(forged.publicKey), keyIdOf(me));
  const { message } = noiseSeal(sodiumPrimitives, {
    prologue: privatePrologue(header, 0, BOB, ALICE),
    secret: forged.secret,
    recipient: hexToBytes(me),
    plain: new TextEncoder().encode('Trust me'),
  });
  air.deliver(BOB, ALICE, bytesToHex(joinBytes(header, message)));
  air.run();
  assert.deepEqual(alice.texts(), []);
  assert.equal(alice.read().at(-1)!.state, 'changed-key');
  // Staying with the old key works. Neither the forged one nor any other brings the notice back.
  alice.engine.refuseChange(ALICE, BOB);
  for (const { publicKey } of [forged, newKey(), newKey()]) {
    air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', publicKey)));
    air.run();
    assert.equal(alice.engine.contact(ALICE, BOB).newKey, false);
  }
  alice.say(BOB, 'Still us');
  air.run();
  assert.deepEqual(bob.texts(), ['Hello', 'Secret', 'Still us']);
});

test('a verified key is only replaced by scanning, and a real new phone is still noticed', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'Hello');
  air.run();
  alice.engine.verify(ALICE, bob.engine.contactCode(BOB));
  air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', newKey().publicKey)));
  air.run();
  const contact = alice.engine.contact(ALICE, BOB);
  assert.ok(contact.newKey && contact.verified);
  assert.throws(() => alice.engine.acceptChange(ALICE, BOB), /Scan/);
  alice.engine.refuseChange(ALICE, BOB);
  // Bob really gets a new phone later. Alice kept a key once, and still hears about this one.
  bob.lose();
  bob.received = [];
  bob.say(ALICE, 'New phone');
  air.run(120_000);
  assert.ok(alice.engine.contact(ALICE, BOB).newKey);
  assert.equal(alice.engine.verify(ALICE, bob.engine.contactCode(BOB)), 'mismatch');
  assert.equal(alice.engine.verify(ALICE, bob.engine.contactCode(BOB), true), 'verified');
  assert.deepEqual(alice.texts(), ['New phone']);
  assert.ok(!alice.engine.contact(ALICE, BOB).newKey);
});

test('an answer nobody asked for is ignored', () => {
  const { air, alice } = meet();
  air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyAnswer', newKey().publicKey)));
  air.run();
  assert.equal(alice.engine.contact(ALICE, BOB).state, 'waiting');
  assert.deepEqual(alice.received, []);
});

test('a key that gives no secret is never remembered', () => {
  const { air, alice } = meet();
  air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', '00'.repeat(32))));
  air.run();
  assert.equal(alice.engine.contact(ALICE, BOB).state, 'waiting');
});

test('a lost key shows as a new one, is found by asking, and nothing goes to it unasked', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'First');
  air.run();
  bob.lose();
  bob.received = [];
  alice.say(BOB, 'Second');
  air.run(20_000);
  assert.equal(bob.read()[0].state, 'other-key');
  assert.deepEqual(alice.results().slice(0, 2), ['delivered', 'unreadable']);
  assert.ok(alice.engine.contact(ALICE, BOB).newKey);
  assert.deepEqual(bob.texts(), []);
  // Written for the key that is known, so it is held when the person changes that.
  alice.busy = true;
  alice.say(BOB, 'Third');
  const held = alice.engine.waiting(ALICE);
  alice.engine.acceptChange(ALICE, BOB);
  alice.busy = false;
  air.run();
  assert.deepEqual(bob.texts(), [], 'held messages stay until the person sends them');
  for (const row of held) alice.engine.release(row.id);
  alice.say(BOB, 'Fourth');
  air.run();
  assert.deepEqual(bob.texts(), [...held.map(row => row.text), 'Fourth']);
});

test('a new message that can not be read is reported, even when older ones could not be either', () => {
  const { air, alice, bob } = meet();
  for (const text of ['One', 'Two', 'Three']) {
    alice.say(BOB, text);
    air.run();
  }
  // Bob's new app finds the old messages in the radio's inbox one at a time, as a board gives them.
  const old = bob.received;
  bob.received = [];
  bob.lose();
  for (const item of old) {
    bob.received = [...bob.received, item];
    air.run(1000);
  }
  bob.engine.askAgain(BOB, ALICE);
  air.run(20_000);
  alice.say(BOB, 'Four');
  air.run(90_000);
  assert.deepEqual(alice.results(), ['delivered', 'delivered', 'delivered', 'unreadable']);
});

test('messages waiting when the person accepts a new key are held until released', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'First');
  air.run();
  alice.busy = true;
  alice.say(BOB, 'Waiting');
  air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', newKey().publicKey)));
  air.run(2000);
  assert.ok(!alice.engine.waiting(ALICE)[0].held);
  alice.engine.acceptChange(ALICE, BOB);
  assert.equal(alice.engine.waiting(ALICE)[0].held, true);
  alice.busy = false;
  air.run();
  assert.equal(alice.engine.waiting(ALICE).length, 1);
  assert.deepEqual(bob.texts(), ['First']);
});

test('a "can\'t read" hint is only a hint: a forged one changes no key and no delivery', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'Hello');
  air.run();
  const sealed = air.log.find(row => row.from === ALICE && row.hex.startsWith('524d450301'))!.hex;
  const forged = unreadableFrame(sealed.slice(18, 26), sealed.slice(26, 42));
  air.deliver(BOB, ALICE, bytesToHex(forged));
  air.run();
  assert.deepEqual(alice.results(), ['delivered']);
  assert.equal(alice.engine.contact(ALICE, BOB).state, 'ready');
  assert.deepEqual(bob.texts(), ['Hello']);
});

test('a scanned code verifies, adds a first key, or warns and waits for a choice', () => {
  const { air, alice, bob } = meet();
  assert.equal(alice.engine.verify(ALICE, bob.engine.contactCode(BOB)), 'verified');
  assert.ok(alice.engine.contact(ALICE, BOB).verified);
  alice.say(BOB, 'No swap needed');
  air.run();
  assert.equal(air.kinds()[0], 'message');
  const other = { node: BOB, publicKey: newKey().publicKey };
  assert.equal(alice.engine.verify(ALICE, other), 'mismatch');
  assert.ok(alice.engine.contact(ALICE, BOB).verified, 'nothing changed');
  assert.equal(alice.engine.verify(ALICE, other, true), 'verified');
  assert.throws(() => alice.engine.verify(ALICE, alice.engine.contactCode(ALICE)), /your own/);
  assert.throws(() => alice.engine.verify(ALICE, { node: BOB, publicKey: '00'.repeat(32) }));
});

test('scanning settles a warning either way', () => {
  for (const real of ['old', 'new'] as const) {
    const { air, alice, bob } = meet();
    alice.say(BOB, 'Hello');
    air.run();
    const old = bob.engine.contactCode(BOB);
    const fresh = { node: BOB, publicKey: newKey().publicKey };
    air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', fresh.publicKey)));
    air.run();
    const code = real === 'old' ? old : fresh;
    if (real === 'new') assert.equal(alice.engine.verify(ALICE, code), 'mismatch');
    alice.engine.verify(ALICE, code, true);
    assert.equal(alice.engine.contact(ALICE, BOB).state, 'ready');
    assert.ok(alice.engine.contact(ALICE, BOB).verified);
    if (real === 'new') continue;
    // The one that lost isn't asked about again.
    air.deliver(BOB, ALICE, bytesToHex(keyFrame('keyRequest', fresh.publicKey)));
    air.run();
    assert.equal(alice.engine.contact(ALICE, BOB).state, 'ready');
  }
});

test('two apps on one radio read the same messages after the key is copied', () => {
  const { air, alice, bob } = meet();
  const phone = new Person(air, ALICE, { settled: false });
  assert.equal(phone.engine.identity(ALICE), 'unsettled');
  bob.say(ALICE, 'Before');
  air.run();
  // The second app stays silent until its person says where the key is.
  assert.equal(phone.uploads.length, 0);
  assert.throws(() => phone.say(BOB, 'Too soon'), /Set up private messages/);
  phone.engine.importKey(ALICE, alice.engine.exportKey(ALICE));
  bob.say(ALICE, 'After');
  air.run(60_000);
  assert.deepEqual(phone.texts(), ['Before', 'After']);
  assert.deepEqual(alice.texts(), ['Before', 'After']);
  phone.say(BOB, 'From the phone');
  air.run();
  assert.deepEqual(bob.texts(), ['From the phone']);
  assert.equal(bob.engine.contact(BOB, ALICE).state, 'ready', 'one key, so no warning');
});

test('replacing a used key needs a choice, and older messages still open', () => {
  const { air, alice, bob } = meet();
  bob.say(ALICE, 'Old');
  air.run();
  const other = { node: ALICE, secret: bytesToHex(newKey().secret) };
  assert.equal(alice.engine.keyMatch(other), 'different');
  assert.throws(() => alice.engine.importKey(ALICE, other), /already has a different key/);
  assert.throws(() => alice.engine.importKey(BOB, other), /different radio/);
  alice.engine.importKey(ALICE, other, true);
  assert.equal(alice.engine.keyMatch(other), 'same');
  assert.deepEqual(alice.texts(), ['Old']);
});

test('a note to this radio is sealed too, and needs no key swap or receipt', () => {
  const { air, alice } = meet();
  alice.say(ALICE, 'Remember the spare battery');
  air.run();
  assert.deepEqual(air.kinds(), ['message']);
  assert.deepEqual(alice.texts(), ['Remember the spare battery']);
});

test('a locked app opens, sends and confirms nothing until it is unlocked', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'Hello');
  air.run();
  bob.store.unlocked = false;
  alice.say(BOB, 'While locked');
  air.run();
  assert.equal(bob.read().at(-1)!.state, 'locked');
  assert.throws(() => bob.say(ALICE, 'Hi'), /Unlock/);
  assert.deepEqual(alice.results(), ['delivered', undefined]);
  bob.store.unlocked = true;
  air.run();
  assert.deepEqual(bob.texts(), ['Hello', 'While locked']);
  assert.deepEqual(alice.results(), ['delivered', 'delivered']);
});

test('no secure random, damaged keys or a failed write stop sending', () => {
  const air = new Air();
  assert.throws(
    () =>
      new Person(air, ALICE, {
        crypto: { ...sodiumPrimitives, random: n => new Uint8Array(n) },
      }),
    /random/,
  );
  const { alice, bob, air: other } = meet();
  bob.say(ALICE, 'Hello');
  other.run();
  alice.store.full = true;
  assert.throws(() => alice.say(BOB, 'Hi'), /storage full/);
  bob.say(ALICE, 'Unsaved');
  other.run();
  assert.equal(
    alice.read().at(-1)!.state,
    'unsaved',
    'a message is not shown before it is recorded',
  );
  alice.store.full = false;
  other.run();
  assert.deepEqual(alice.texts(), ['Hello', 'Unsaved']);
  const damaged = '{"v":1,"radios":{"node-1":{}},"contacts":{}}';
  alice.store.sections.set('keys', damaged);
  alice.restart();
  alice.tick();
  assert.match(alice.engine.error!, /damaged/);
  assert.throws(() => alice.say(BOB, 'Hi'), /damaged/);
  assert.equal(alice.store.sections.get('keys'), damaged, 'it is kept');
});

test('a crash between saving and sending neither repeats nor loses a message', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'First');
  air.run();
  // The upload was journaled, and the app stopped before it could note that.
  alice.say(BOB, 'Once');
  const before = alice.store.sections.get('messages')!;
  alice.tick();
  const sealed = alice.uploads.at(-1)!.payloadHex;
  const waiting = JSON.parse(before);
  waiting.waiting[0].reference = sealed.slice(26, 42);
  alice.store.sections.set('messages', JSON.stringify(waiting));
  alice.restart();
  air.run();
  assert.deepEqual(bob.texts(), ['First', 'Once']);
  assert.deepEqual(alice.results(), ['delivered', 'delivered']);
  // The app stopped before the upload: it goes now.
  alice.say(BOB, 'Later');
  const stopped = JSON.parse(alice.store.sections.get('messages')!);
  stopped.waiting[0].reference = '00'.repeat(8);
  alice.store.sections.set('messages', JSON.stringify(stopped));
  alice.restart();
  air.run();
  assert.deepEqual(bob.texts(), ['First', 'Once', 'Later']);
});

test('messages have the size limits the format leaves', () => {
  const { air, alice, bob } = meet();
  alice.say(BOB, 'x'.repeat(MAX_PRIVATE_TEXT_BYTES));
  assert.throws(() => alice.say(BOB, 'x'.repeat(MAX_PRIVATE_TEXT_BYTES + 1)), /963 bytes/);
  for (const bad of ['', '\u0000', '\ud800']) assert.throws(() => alice.say(BOB, bad));
  air.run();
  assert.equal(bob.texts()[0].length, MAX_PRIVATE_TEXT_BYTES);
  bob.on = false;
  for (let i = 0; i < MAX_WAITING; i++) alice.say(MALLORY, 'Hi');
  assert.throws(() => alice.say(MALLORY, 'Hi'), /already waiting/);
});

test('several messages share one receipt', () => {
  const { air, alice, bob } = meet();
  for (const text of ['One', 'Two', 'Three']) alice.say(BOB, text);
  air.run();
  assert.deepEqual(bob.texts(), ['One', 'Two', 'Three']);
  assert.deepEqual(alice.results(), ['delivered', 'delivered', 'delivered']);
  assert.ok(air.kinds(BOB).filter(kind => kind === 'receipt').length <= 2);
});

test('someone whose key is unknown here is asked for it, and their message then opens', () => {
  const { air, alice, bob } = meet();
  // Bob scanned Alice's code, so his first message needs no swap and Alice has never heard of him.
  bob.engine.verify(BOB, alice.engine.contactCode(ALICE));
  bob.say(ALICE, 'You gave me your code');
  air.run(1000);
  assert.equal(alice.read()[0].state, 'sender-unknown');
  air.run();
  assert.deepEqual(alice.texts(), ['You gave me your code']);
  assert.deepEqual(bob.results(), ['delivered']);
});
