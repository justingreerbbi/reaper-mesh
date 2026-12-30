import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newSecret, noiseOpen, noiseSeal } from '../../packages/agent-core/noise.ts';
import {
  bytesToHex as hex,
  hexToBytes as bytes,
  isOpenDirect,
  isPrivateControl,
  joinBytes,
  keyFrame,
  MAX_PRIVATE_TEXT_BYTES,
  parsePrivateFrame,
  privateNode,
  privatePrologue,
  PRIVATE_OVERHEAD_BYTES,
  sealedHeader,
  unreadableFrame,
} from '../../packages/protocol/private-message.ts';
import {
  PrivateVault,
  privateSectionKey,
  PRIVATE_WRAP_KEY,
  sodiumPrimitives as crypto,
} from '../../agents/web/private-crypto.ts';
import {
  formatContactCode,
  parseContactCode,
  parsePrivateKeyCode,
} from '../../agents/web/private-code.ts';
import { parseChannelCode } from '../../agents/web/channel-codes.ts';
import { EncryptionVault, ENCRYPTION_VAULT_KEY } from '../../agents/web/encryption.ts';
import { clearLocalAppData } from '../../agents/web/local-data.ts';

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/private-messages-v1.json', import.meta.url), 'utf8'),
);
const person = (node: string) =>
  vectors.people.find((row: { node: string }) => row.node === node) as {
    node: string;
    secret: string;
    publicKey: string;
    keyId: string;
  };

class MemoryStorage {
  values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

test('Noise K matches the published test vector', () => {
  const v = vectors.noise;
  const sealed = noiseSeal(crypto, {
    prologue: bytes(v.prologue),
    secret: bytes(v.senderSecret),
    recipient: bytes(v.recipientPublic),
    plain: bytes(v.payload),
    ephemeral: bytes(v.ephemeralSecret),
  });
  assert.equal(hex(sealed.message), v.message);
  assert.equal(hex(sealed.hash), v.hash);
  const opened = noiseOpen(crypto, {
    prologue: bytes(v.prologue),
    secret: bytes(v.recipientSecret),
    sender: bytes(v.senderPublic),
    message: bytes(v.message),
  });
  assert.equal(hex(opened.plain), v.payload);
  assert.equal(hex(opened.hash), v.hash);
});

test('the frames both apps share are made and opened byte for byte', () => {
  for (const row of vectors.frames) {
    const from = person(row.from),
      to = person(row.to);
    const header = sealedHeader(row.kind, from.keyId, to.keyId);
    const prologue = privatePrologue(header, row.channel, row.from, row.to);
    const { message } = noiseSeal(crypto, {
      prologue,
      secret: bytes(from.secret),
      recipient: bytes(to.publicKey),
      plain: bytes(row.plain),
      ephemeral: bytes(row.ephemeral),
    });
    assert.equal(hex(joinBytes(header, message)), row.payload);
    const frame = parsePrivateFrame(bytes(row.payload));
    assert.ok(frame && 'noise' in frame);
    assert.equal(frame.kind, row.kind);
    const open = (change: Partial<{ prologue: Uint8Array; secret: string; sender: string }>) =>
      noiseOpen(crypto, {
        prologue: change.prologue ?? prologue,
        secret: bytes(change.secret ?? to.secret),
        sender: bytes(change.sender ?? from.publicKey),
        message: frame.noise,
      });
    assert.equal(hex(open({}).plain), row.plain);
    assert.throws(() => open({ secret: from.secret }), 'another recipient');
    assert.throws(() => open({ sender: to.publicKey }), 'another sender');
    for (const wrong of [
      privatePrologue(header, row.channel, row.to, row.from),
      privatePrologue(header, row.channel + 1, row.from, row.to),
      privatePrologue(sealedHeader('message', to.keyId, from.keyId), row.channel, row.from, row.to),
      privatePrologue(header, row.channel, 'node-00000000bb02a491', row.to),
    ])
      assert.throws(() => open({ prologue: wrong }));
    for (const at of [0, 31, 32, frame.noise.length - 1]) {
      const damaged = frame.noise.slice();
      damaged[at] ^= 1;
      assert.throws(() =>
        noiseOpen(crypto, {
          prologue,
          secret: bytes(to.secret),
          sender: bytes(from.publicKey),
          message: damaged,
        }),
      );
    }
  }
  assert.equal(PRIVATE_OVERHEAD_BYTES, 61);
  assert.equal(MAX_PRIVATE_TEXT_BYTES, 963);
});

test('each message has a fresh ephemeral key', () => {
  const [alice, bob] = vectors.people;
  const seal = () =>
    hex(
      noiseSeal(crypto, {
        prologue: new Uint8Array(0),
        secret: bytes(alice.secret),
        recipient: bytes(bob.publicKey),
        plain: new Uint8Array([1]),
      }).message,
    );
  assert.notEqual(seal().slice(0, 64), seal().slice(0, 64));
});

test('a predictable public key and a broken random source are refused', () => {
  const [alice] = vectors.people;
  for (const recipient of [
    new Uint8Array(32),
    new Uint8Array(32).fill(0).map((_, i) => +(i === 0)),
  ])
    assert.throws(() =>
      noiseSeal(crypto, {
        prologue: new Uint8Array(0),
        secret: bytes(alice.secret),
        recipient,
        plain: new Uint8Array([1]),
      }),
    );
  assert.throws(() => newSecret({ ...crypto, random: n => new Uint8Array(n) }), /random/);
  assert.throws(() => newSecret({ ...crypto, random: () => new Uint8Array(4) }));
});

test('frames are parsed strictly', () => {
  const { controls, frames } = vectors;
  assert.equal(parsePrivateFrame(bytes(controls.keyRequest))?.kind, 'keyRequest');
  assert.equal(parsePrivateFrame(bytes(controls.keyAnswer))?.kind, 'keyAnswer');
  assert.equal(parsePrivateFrame(bytes(controls.unreadable))?.kind, 'unreadable');
  assert.equal(controls.keyRequest, hex(keyFrame('keyRequest', person(frames[0].from).publicKey)));
  assert.throws(() => keyFrame('keyRequest', 'ab'));
  assert.throws(() => unreadableFrame('ab', 'cd'));
  for (const good of [...Object.values<string>(controls), frames[0].payload, frames[3].payload]) {
    const raw = bytes(good);
    const wrong = (at: number, value: number) => {
      const next = raw.slice();
      next[at] = value;
      return next;
    };
    assert.equal(parsePrivateFrame(wrong(3, 2)), undefined, 'another version');
    assert.equal(parsePrivateFrame(wrong(4, 0)), undefined, 'no kind');
    assert.equal(parsePrivateFrame(wrong(4, 6)), undefined, 'an unknown kind');
    assert.equal(parsePrivateFrame(raw.slice(0, 5)), undefined);
  }
  for (const control of Object.values<string>(controls)) {
    assert.ok(isPrivateControl(control));
    assert.equal(parsePrivateFrame(bytes(`${control}00`)), undefined, 'trailing bytes');
    assert.equal(parsePrivateFrame(bytes(control.slice(0, -2))), undefined, 'cut short');
  }
  assert.equal(parsePrivateFrame(bytes(`${frames[3].payload}00`)), undefined, 'a partial receipt');
  assert.equal(parsePrivateFrame(bytes(`${frames[2].payload}00`)), undefined, 'too long');
  assert.ok(!isPrivateControl(frames[0].payload));
  assert.ok(isPrivateControl(frames[3].payload));
  assert.equal(privateNode('heltec-001122334455'), 'node-0000001122334455');
  for (const bad of ['broadcast', 'node-1', 'node-00000000A1B2C3D4', '', undefined])
    assert.equal(privateNode(bad), undefined);
});

test('contact and private key codes are separate types and check the node ID', () => {
  const [alice, bob] = vectors.people;
  assert.deepEqual(parseContactCode(`Scan this: ${vectors.codes.contact}`), {
    node: bob.node,
    publicKey: bob.publicKey,
  });
  assert.deepEqual(parsePrivateKeyCode(vectors.codes.privateKey), {
    node: alice.node,
    secret: alice.secret,
  });
  assert.throws(() => parseContactCode(vectors.codes.privateKey));
  assert.throws(() => parsePrivateKeyCode(vectors.codes.contact));
  for (const code of Object.values<string>(vectors.codes))
    assert.throws(() => parseChannelCode(code), /isn't a Reaper Mesh channel code/);
  assert.throws(() => formatContactCode({ node: 'node-1', publicKey: bob.publicKey }));
  const forged = `RMID1.${Buffer.from(
    JSON.stringify({ format: 'RMID1', node: 'broadcast', key: bob.publicKey }),
  ).toString('base64url')}`;
  assert.throws(() => parseContactCode(forged));
});

test('private keys follow the app PIN, and a lock takes them out of reach', () => {
  const storage = new MemoryStorage();
  const vault = new PrivateVault(storage);
  assert.ok(vault.unlocked);
  vault.write('keys', { secret: 'abcdef' });
  assert.ok(!storage.getItem(privateSectionKey('keys'))!.includes('abcdef'));
  assert.ok(vault.unlock('1234'), 'setting a PIN wraps the keys');
  assert.ok(vault.protected);
  assert.ok(!storage.getItem(PRIVATE_WRAP_KEY)!.includes('"key"'));
  vault.lock();
  assert.throws(() => vault.read('keys'), /Unlock/);
  assert.throws(() => vault.write('keys', {}), /Unlock/);

  const later = new PrivateVault(storage);
  assert.ok(!later.unlocked);
  assert.equal(later.unlock('9999'), false);
  assert.ok(!later.unlocked);
  assert.equal(later.unlock('1234'), true);
  assert.deepEqual(later.read('keys'), { secret: 'abcdef' });
  later.unprotect();
  assert.deepEqual(new PrivateVault(storage).read('keys'), { secret: 'abcdef' });
});

test('a section can not stand in for another, and damage or a lost key is not replaced', () => {
  const storage = new MemoryStorage();
  const vault = new PrivateVault(storage);
  vault.write('keys', { a: 1 });
  storage.setItem(privateSectionKey('traffic'), storage.getItem(privateSectionKey('keys'))!);
  assert.throws(() => vault.read('traffic'));
  storage.removeItem(PRIVATE_WRAP_KEY);
  const lost = new PrivateVault(storage);
  assert.ok(lost.protected && !lost.unlocked);
  assert.ok(storage.getItem(privateSectionKey('keys')));
  assert.equal(storage.getItem(PRIVATE_WRAP_KEY), null, 'no new key is made over old data');
  lost.startOver();
  assert.ok(lost.unlocked);
  assert.equal(lost.read('keys'), undefined);
  const readOnly = new PrivateVault(new MemoryStorage(), () => false);
  assert.ok(!readOnly.unlocked);
});

test('an earlier version rewriting its vault leaves private keys alone, and a wipe takes them', () => {
  const storage = new MemoryStorage();
  new PrivateVault(storage).write('keys', { a: 1 });
  // What earlier versions do on any key change: write back only the fields they know.
  const vault = new EncryptionVault(storage);
  vault.generate(5);
  const saved = JSON.parse(storage.getItem(ENCRYPTION_VAULT_KEY)!);
  assert.deepEqual(Object.keys(saved.record).sort(), ['keys', 'seen', 'v']);
  assert.deepEqual(new PrivateVault(storage).read('keys'), { a: 1 });
  clearLocalAppData(storage);
  assert.equal(storage.length, 0);
});

test('a direct message that is not private is open, whoever it says it is from', () => {
  const me = 'node-0000000000000001',
    peer = 'node-0000000000000002';
  const channelSealed = `524d4502${'00'.repeat(80)}`;
  for (const payload of [undefined, '', channelSealed, '524d450301'])
    assert.equal(isOpenDirect(peer, me, payload), true);
  assert.equal(isOpenDirect(me, peer, undefined), true, 'a sent one too');
  assert.equal(isOpenDirect(peer, 'broadcast', undefined), false);
  assert.equal(isOpenDirect(peer, undefined, undefined), false);
  assert.equal(isOpenDirect('heltec-000000000001', me, undefined), false, 'a note to itself');
  const sealed = vectors.frames[0].payload;
  assert.equal(isOpenDirect(peer, me, sealed), false);
});
