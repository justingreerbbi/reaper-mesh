// Signed channel messages (D79), signed Public messages (D80) and what is inside a sealed message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EncryptionVault } from '../../agents/web/encryption.ts';
import { PrivateVault, sodiumPrimitives as crypto } from '../../agents/web/private-crypto.ts';
import {
  openChannelMessage,
  readPublicMessage,
  sealChannelMessage,
  signPublicMessage,
  type ChannelKey,
} from '../../packages/agent-core/channel-messages.ts';
import { PrivateMessages } from '../../packages/agent-core/private-messages.ts';
import { sign, signingKey, verifySignature } from '../../packages/agent-core/signing.ts';
import { MAX_CHANNEL_TEXT_BYTES } from '../../packages/protocol/channel-message.ts';
import {
  contentBytes,
  decodeContent,
  encodeContent,
  splitContent,
  writtenNote,
  type Content,
} from '../../packages/protocol/content.ts';
import { bytesToHex as hex, hexToBytes as bytes } from '../../packages/protocol/private-message.ts';
import { memoryStore } from './public-key.ts';
import { ALICE, BOB, MALLORY, meet, Person, TestStore } from './private-people.ts';

const fixture = JSON.parse(
  readFileSync(
    new URL('../../packages/protocol/fixtures/channel-messages-v4.json', import.meta.url),
    'utf8',
  ),
);
const [alice, bob] = fixture.people;
const key: ChannelKey = {
  key: bytes(fixture.channelKey.key),
  keyId: fixture.channelKey.keyId,
};
const channel: number = fixture.channelKey.channel;
const writtenAt = 1_800_000_000_000;
const words = (text: string): Content => ({ kind: 'text', text, writtenAt });
const signer = (secret: string, noise?: string) => (message: Uint8Array) =>
  sign(crypto, bytes(secret), message, noise ? bytes(noise) : undefined);

test('signatures match the shared vectors, and another library accepts them as Ed25519', () => {
  for (const row of fixture.signatures) {
    const message = bytes(row.message);
    assert.equal(hex(sign(crypto, bytes(row.secret), message, bytes(row.noise))), row.signature);
    assert.ok(verifySignature(crypto, bytes(row.publicKey), message, bytes(row.signature)));
    const spki = Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'),
      signingKey(bytes(row.publicKey))!,
    ]);
    const publicKey = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    assert.ok(verify(null, message, publicKey, bytes(row.signature)));
  }
});

test('a signature fails for any other message, key or byte', () => {
  const [row] = fixture.signatures;
  const good = bytes(row.signature),
    owner = bytes(row.publicKey),
    message = bytes(row.message);
  assert.ok(!verifySignature(crypto, bytes(bob.publicKey), message, good));
  assert.ok(!verifySignature(crypto, owner, new Uint8Array([1]), good));
  for (let at = 0; at < 64; at += 7) {
    const damaged = good.slice();
    damaged[at] ^= 1;
    assert.ok(!verifySignature(crypto, owner, message, damaged));
  }
  assert.ok(!verifySignature(crypto, owner, message, good.slice(1)));
  // Keys that every message would verify under.
  for (const weak of [
    new Uint8Array(32),
    new Uint8Array(32).fill(255),
    bytes('01' + '00'.repeat(31)),
  ])
    assert.ok(!verifySignature(crypto, weak, message, new Uint8Array(64)));
});

test('the envelopes both apps share are made and opened byte for byte', () => {
  for (const row of fixture.sealed) {
    const made = sealChannelMessage(crypto, {
      key,
      channel,
      sender: row.sender,
      content: row.content,
      nonce: bytes(row.nonce),
      ...(row.noise ? { sign: signer(alice.secret, row.noise) } : {}),
    });
    assert.equal(hex(made), row.payload);
    const opened = openChannelMessage(crypto, {
      envelope: made,
      keys: [key],
      channel,
      sender: row.sender,
    });
    assert.ok(typeof opened !== 'string');
    assert.deepEqual(opened.content, row.content);
    assert.equal(!!opened.signed, !!row.noise);
    if (!opened.signed) continue;
    const { message, signature } = opened.signed;
    assert.ok(verifySignature(crypto, bytes(alice.publicKey), message, signature));
  }
  const { publicMessage: row } = fixture;
  const made = signPublicMessage(row.sender, row.content, signer(alice.secret, row.noise));
  assert.equal(hex(made), row.payload);
  const read = readPublicMessage(made, row.sender)!;
  assert.deepEqual(read.content, row.content);
  assert.ok(
    verifySignature(crypto, bytes(alice.publicKey), read.signed!.message, read.signed!.signature),
  );
});

test('address keys match the shared vectors, and both ends work out the same one', () => {
  const vault = new EncryptionVault(memoryStore());
  const code = { format: 'RMKEY1', channel, epoch: 1, ...fixture.channelKey };
  vault.importBundle(`RMKEY1.${Buffer.from(JSON.stringify(code)).toString('base64url')}`, channel);
  assert.deepEqual(vault.addressKeys(), [{ channel, key: fixture.addressKeys.channel }]);
  for (const [me, them] of [
    [alice, bob],
    [bob, alice],
  ]) {
    const engine = new PrivateMessages(crypto, new TestStore());
    engine.importKey(me.node, { node: me.node, secret: me.secret });
    engine.verify(me.node, { node: them.node, publicKey: them.publicKey });
    assert.deepEqual(engine.addressKeys(me.node), [
      { node: them.node, key: fixture.addressKeys.person },
    ]);
  }
});

test('another member can not pass off a message as someone else, or move one of theirs', () => {
  const sealed = bytes(fixture.sealed[0].payload);
  const open = (envelope: Uint8Array, sender = alice.node, where = channel, keys = [key]) =>
    openChannelMessage(crypto, { envelope, keys, channel: where, sender });
  assert.equal(open(sealed, bob.node), 'invalid', 'another sender in the radio header');
  assert.equal(open(sealed, alice.node, channel + 1), 'invalid', 'another channel');
  const other = { key: crypto.random(32), keyId: '0011223344556677' };
  assert.equal(open(sealed, alice.node, channel, [other]), 'key-needed');
  const opened = open(sealed);
  assert.ok(typeof opened !== 'string' && opened.signed);
  // Bob has the channel's key, so he can seal Alice's words and signature again as a new message.
  const again = sealChannelMessage(crypto, {
    key,
    channel,
    sender: alice.node,
    content: words('Meet at the north gate 📻'),
    sign: () => opened.signed!.signature,
  });
  const read = open(again);
  assert.ok(typeof read !== 'string' && read.signed);
  assert.ok(
    !verifySignature(crypto, bytes(alice.publicKey), read.signed!.message, read.signed!.signature),
  );
});

test('a changed or cut signed Public message never verifies', () => {
  const { publicMessage: row } = fixture;
  const raw = bytes(row.payload);
  for (let at = 0; at < raw.length; at += 5) {
    const damaged = raw.slice();
    damaged[at] ^= 1;
    const read = readPublicMessage(damaged, row.sender);
    assert.ok(
      !read ||
        !verifySignature(
          crypto,
          bytes(alice.publicKey),
          read.signed!.message,
          read.signed!.signature,
        ),
    );
  }
  const moved = readPublicMessage(raw, bob.node)!;
  assert.ok(
    !verifySignature(
      crypto,
      bytes(alice.publicKey),
      moved.signed!.message,
      moved.signed!.signature,
    ),
  );
  assert.equal(readPublicMessage(raw.slice(0, 40), row.sender), undefined);
});

test('content keeps its type, and nothing can pretend to be another one', () => {
  const position = fixture.sealed[2].content as Content;
  for (const content of [
    words('RMAP is a word'),
    words('RMAP1:{"v":1}'),
    position,
    { kind: 'keyWanted', node: BOB, writtenAt },
    { kind: 'myKey', publicKey: bob.publicKey, writtenAt },
  ] as Content[]) {
    assert.deepEqual(decodeContent(encodeContent(content)), content);
    const signed = splitContent(
      new Uint8Array([...encodeContent(content, true), ...new Uint8Array(64)]),
    );
    assert.ok(signed?.signature);
    assert.deepEqual(decodeContent(signed.content), content);
  }
  const raw = (type: number, body: Uint8Array) => new Uint8Array([type, 0, 0, 0, 1, ...body]);
  const utf8 = (text: string) => new TextEncoder().encode(text);
  assert.equal(decodeContent(raw(1, utf8('RMAP1:{}'))), undefined, 'a map item sent as words');
  assert.equal(decodeContent(raw(1, utf8('a\u0000b'))), undefined);
  assert.equal(decodeContent(raw(1, new Uint8Array([0xff]))), undefined);
  assert.equal(decodeContent(raw(1, new Uint8Array(0))), undefined);
  assert.equal(decodeContent(raw(0, utf8('x'))), undefined);
  assert.equal(decodeContent(raw(3, new Uint8Array(14))), undefined);
  assert.equal(decodeContent(raw(4, new Uint8Array(7))), undefined);
  assert.equal(decodeContent(raw(5, new Uint8Array(33))), undefined);
  assert.equal(decodeContent(raw(9, new Uint8Array(3)))?.kind, 'unknown', 'from a newer app');
  assert.equal(splitContent(raw(0x81, new Uint8Array(63))), undefined, 'no room for a signature');
  assert.throws(() => encodeContent(words('')));
  assert.throws(() => encodeContent({ kind: 'text', text: 'x', writtenAt: -1 }), /clock/);
  assert.equal(contentBytes('📻'), 9);
  assert.equal(MAX_CHANNEL_TEXT_BYTES, 907);
});

test('a message says when it was written only if that differs from when it came', () => {
  const now = writtenAt;
  assert.equal(writtenNote(now - 9 * 60_000, now), undefined);
  assert.equal(writtenNote(now - 11 * 60_000, now), 'earlier');
  assert.equal(writtenNote(now + 11 * 60_000, now), 'later');
  assert.equal(writtenNote(undefined, now), undefined);
});

test('the app says whose signature it is, and follows a key change', () => {
  const { air, alice: a, bob: b } = meet();
  const mallory = new Person(air, MALLORY);
  const proof = (person: Person) => {
    const message = new Uint8Array([1, 2, 3]);
    return { message, signature: person.engine.signer(person.node)!(message)! };
  };
  const seen = (person: Person, from = ALICE) => b.engine.signature(BOB, from, proof(person));
  assert.equal(seen(a), 'unknown');
  assert.equal(b.engine.signature(BOB, ALICE, undefined), 'unsigned');
  a.say(BOB, 'Hello');
  air.run();
  assert.equal(seen(a), 'known');
  assert.equal(seen(mallory), 'different');
  b.engine.verify(BOB, a.engine.contactCode(ALICE));
  assert.equal(seen(a), 'verified');
  const before = proof(a);
  a.lose();
  b.engine.verify(BOB, a.engine.contactCode(ALICE), true);
  assert.equal(b.engine.signature(BOB, ALICE, before), 'earlier');
  assert.equal(seen(a), 'verified');
  assert.equal(b.engine.signature(BOB, BOB, proof(b)), 'verified', 'their own');
  b.store.unlocked = false;
  b.restart();
  assert.equal(seen(a), 'locked');
});

test('a radio whose key is not settled signs nothing', () => {
  const engine = new PrivateMessages(crypto, new PrivateVault(memoryStoreFull()));
  assert.equal(engine.signer(ALICE), undefined);
  engine.prepare(ALICE);
  assert.equal(engine.signer(ALICE), undefined);
  engine.settle(ALICE);
  assert.equal(engine.signer(ALICE)?.(new Uint8Array(1))?.length, 64);
});
const memoryStoreFull = () => ({ ...memoryStore(), removeItem: () => {} });
