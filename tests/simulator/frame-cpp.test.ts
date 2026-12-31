import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'reaper-frame-'));
const binary = join(directory, 'frame-test');
after(() => rmSync(directory, { recursive: true, force: true }));
const sanitizers =
  process.platform === 'darwin' && process.env.REAPER_ASAN !== '1'
    ? 'undefined'
    : 'address,undefined';
execFileSync(
  process.env.CXX || 'c++',
  [
    '-std=c++17',
    '-O1',
    '-Wall',
    '-Wextra',
    '-Werror',
    '-pedantic',
    `-fsanitize=${sanitizers}`,
    '-fno-sanitize-recover=all',
    '-fno-omit-frame-pointer',
    '-Ifirmware/components/reaper_protocol/include',
    '-Ifirmware/components/reaper_mesh/include',
    '-Ifirmware/components/reaper_crypto/include',
    'firmware/components/reaper_protocol/protocol.cpp',
    'firmware/components/reaper_mesh/radio_packet.cpp',
    'firmware/components/reaper_mesh/frame.cpp',
    'firmware/components/reaper_mesh/address_book.cpp',
    'firmware/tests/crypto_host/crypto_host.cpp',
    'firmware/tests/frame_test.cpp',
    '-o',
    binary,
  ],
  { stdio: 'pipe', timeout: 60000 },
);

// An independent implementation of the contract, using Node's crypto rather than the C++ code.
const hmac = (key: Uint8Array, ...parts: Uint8Array[]) => {
  const digest = createHmac('sha256', key);
  for (const part of parts) digest.update(part);
  return digest.digest();
};
const label = (key: Uint8Array, text: string) => hmac(key, Buffer.from(text, 'ascii'));
const ratchet = (chain: Uint8Array, epoch: number) => {
  let key = chain;
  for (let i = 0; i < epoch; i++) key = label(key, 'reaper-v3 ratchet');
  return key;
};
type Vector = {
  name: string;
  relayChain: string;
  teamChain: string;
  cover: string;
  epoch: number;
  hops: number;
  limit: number;
  nonce: string;
  kind: number;
  channel: number;
  origin: string;
  destination: string;
  boot: number;
  sequence: number;
  count: number;
  index: number;
  total: number;
  body: string;
  // The address key of the pair or the channel. Present on hidden frames only.
  address?: string;
  // A route note, on some private messages and their answers.
  route?: {
    kind: number;
    label: number;
    key?: string;
    relays?: number;
    ask?: boolean;
    names?: number[];
  };
  frame: string;
};
const NONCE_AT = 2;
const EPOCH_AT = 10;
function clearHeader(first: number, vector: { cover: string; epoch: number; nonce: string }) {
  const clear = Buffer.alloc(14);
  clear[0] = first;
  const nonce = Buffer.from(vector.nonce, 'hex');
  nonce.copy(clear, NONCE_AT);
  const mask = hmac(Buffer.from(vector.cover, 'hex'), nonce);
  clear.writeUInt16LE(vector.epoch, EPOCH_AT);
  for (let i = 0; i < 4; i++) clear[EPOCH_AT + i]! ^= mask[i]!;
  return clear;
}
function ccm(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, plain: Uint8Array) {
  const cipher = createCipheriv('aes-256-ccm', key, nonce, { authTagLength: 8 });
  cipher.setAAD(aad, { plaintextLength: plain.length });
  const sealed = cipher.update(plain);
  cipher.final();
  const tag = cipher.getAuthTag();
  const opener = createDecipheriv('aes-256-ccm', key, nonce, { authTagLength: 8 });
  opener.setAuthTag(tag);
  opener.setAAD(aad, { plaintextLength: sealed.length });
  assert.deepEqual(opener.update(sealed), Buffer.from(plain));
  opener.final();
  return Buffer.concat([sealed, tag]);
}
function openPacket(vector: Vector) {
  const body = Buffer.from(vector.body, 'hex');
  const plain = Buffer.alloc(32 + body.length);
  plain[0] = vector.kind;
  plain.writeUInt32LE(vector.channel, 1);
  plain.writeBigUInt64LE(BigInt(vector.origin), 5);
  plain.writeBigUInt64LE(BigInt(vector.destination), 13);
  plain.writeUInt32LE(vector.boot, 21);
  plain.writeUInt32LE(vector.sequence, 25);
  plain[29] = (vector.count << 4) | vector.index;
  plain.writeUInt16LE(vector.total, 30);
  body.copy(plain, 32);
  return plain;
}
function hiddenPacket(vector: Vector, address: Uint8Array) {
  const body = Buffer.from(vector.body, 'hex');
  const header = Buffer.alloc(vector.channel ? 20 : 12);
  const higher = !vector.channel && BigInt(vector.origin) > BigInt(vector.destination);
  header[0] = vector.kind | (higher ? 0x80 : 0);
  header[1] = (vector.count << 4) | vector.index;
  header.writeUInt16LE(vector.total, 2);
  header.writeUInt32LE(vector.boot, 4);
  header.writeUInt32LE(vector.sequence, 8);
  if (vector.channel) header.writeBigUInt64LE(BigInt(vector.origin), 12);
  const plain = Buffer.concat([header, Buffer.alloc(Math.ceil(body.length / 16) * 16)]);
  body.copy(plain, header.length);
  const nonce = Buffer.from(vector.nonce, 'hex');
  const find = hmac(label(address, 'reaper-v3 find'), nonce).subarray(0, 2);
  const prefix = Buffer.concat([Buffer.from([8]), find]);
  const seal = label(address, 'reaper-v3 header');
  return Buffer.concat([prefix, ccm(seal, Buffer.concat([nonce, Buffer.alloc(5)]), prefix, plain)]);
}
function routeNote(vector: Vector, tagKey: Uint8Array) {
  if (!vector.route) return Buffer.alloc(0);
  const { kind, label: mark, key = '', relays = 0, ask, names } = vector.route;
  const signed = Buffer.alloc(names ? 21 : 0);
  names?.forEach((name, i) => signed.writeUIntLE(name, 3 * i, 3));
  const note = Buffer.concat([Buffer.alloc(4), Buffer.from(key, 'hex')]);
  note[0] = kind | (ask ? 4 : 0) | (names ? 8 : 0) | (relays << 4);
  note.writeUIntLE(mark, 1, 3);
  // The names have a mask of their own.
  const masked = (part: Uint8Array, text: string) => {
    const mask = hmac(tagKey, Buffer.from(text), Buffer.from(vector.nonce, 'hex'));
    return part.map((byte, i) => byte ^ mask[i]!);
  };
  return Buffer.concat([
    masked(note, 'reaper-v3 route note'),
    masked(signed, 'reaper-v3 route names'),
  ]);
}
function reference(vector: Vector) {
  const relayChain = ratchet(Buffer.from(vector.relayChain, 'hex'), vector.epoch);
  const teamChain = ratchet(Buffer.from(vector.teamChain, 'hex'), vector.epoch);
  const clear = clearHeader(vector.route ? 0x23 : 3, vector);
  clear[1] = vector.limit << 4;
  const plain = vector.address
    ? hiddenPacket(vector, Buffer.from(vector.address, 'hex'))
    : openPacket(vector);
  const epoch = Buffer.alloc(5);
  epoch.writeUInt16LE(vector.epoch);
  const nonce = Buffer.concat([Buffer.from(vector.nonce, 'hex'), epoch]);
  const sealed = ccm(label(teamChain, 'reaper-v3 frame'), nonce, clear, plain);
  const tagKey = label(relayChain, 'reaper-v3 relay tag');
  const note = routeNote(vector, tagKey);
  const relayTag = hmac(tagKey, clear, note, sealed);
  const header = Buffer.from(clear);
  header[1] = (vector.limit << 4) | vector.hops;
  return Buffer.concat([header, note, sealed, relayTag.subarray(0, 4)]).toString('hex');
}
type ProofVector = {
  relayChain: string;
  cover: string;
  epoch: number;
  hops: number;
  nonce: string;
  proof: string;
  frame: string;
};
const path = 'packages/protocol/fixtures/frame-v3.json';
const fixture = JSON.parse(readFileSync(path, 'utf8')) as {
  vectors: Vector[];
  proofChain: { seed: string; proofs: string[] };
  proofFrames: ProofVector[];
  route: {
    address: string;
    nonce: string;
    key: string;
    followLabel: number;
    node: string;
    pathKey: string;
    name: number;
  };
};
function routeKey({ address, nonce, node }: typeof fixture.route) {
  const find = label(Buffer.from(address, 'hex'), 'reaper-v3 find');
  const at = Buffer.from(nonce, 'hex');
  const key = hmac(find, Buffer.from('reaper-v3 route key'), at).subarray(0, 8);
  const followLabel = hmac(key, Buffer.from('reaper-v3 follow'), at).readUIntLE(0, 3);
  const path = hmac(key, Buffer.from('reaper-v3 route path'), at);
  const id = Buffer.alloc(8);
  id.writeBigUInt64LE(BigInt(node));
  const name = hmac(path, id).readUIntLE(0, 3);
  return { key: key.toString('hex'), followLabel, pathKey: path.toString('hex'), name };
}
const previousProof = (proof: Uint8Array) => label(proof, 'reaper-v3 epoch proof');
function proofFrame(vector: ProofVector) {
  const relayChain = ratchet(Buffer.from(vector.relayChain, 'hex'), vector.epoch);
  const clear = clearHeader(0x13, vector);
  clear[1] = vector.hops << 4;
  const body = Buffer.concat([Buffer.from([1]), Buffer.from(vector.proof, 'hex')]);
  const tag = hmac(label(relayChain, 'reaper-v3 relay tag'), clear, body);
  const header = Buffer.from(clear);
  header[1] = (vector.hops << 4) | vector.hops;
  return Buffer.concat([header, body, tag.subarray(0, 4)]).toString('hex');
}
// A deliberate change of the format: REAPER_WRITE_VECTORS=1 writes the file from this reference.
if (process.env.REAPER_WRITE_VECTORS === '1') {
  for (const vector of fixture.vectors) vector.frame = reference(vector);
  let proof: Uint8Array = Buffer.from(fixture.proofChain.seed, 'hex');
  fixture.proofChain.proofs = fixture.proofChain.proofs.map(() => {
    const at = Buffer.from(proof).toString('hex');
    proof = previousProof(proof);
    return at;
  });
  for (const vector of fixture.proofFrames) vector.frame = proofFrame(vector);
  Object.assign(fixture.route, routeKey(fixture.route));
  writeFileSync(path, `${JSON.stringify(fixture, null, 2)}\n`);
}

test('Radio version 3 vectors match an independent Node implementation', () => {
  for (const vector of fixture.vectors) assert.equal(reference(vector), vector.frame, vector.name);
});
test('A hidden frame shows no ID, channel or length to someone with the network key', () => {
  const [direct, back, ack, channel] = fixture.vectors.filter(vector => vector.address);
  // Five bytes of text and sixteen look alike, and the 32-byte open header is gone.
  assert.equal(direct!.frame.length / 2, 14 + 3 + 12 + 16 + 8 + 12);
  assert.equal(back!.frame.length, direct!.frame.length);
  assert.equal(ack!.frame.length / 2, 14 + 3 + 12 + 8 + 12);
  assert.equal(channel!.frame.length / 2, 14 + 3 + 20 + 16 + 8 + 12);
});
test('A route key and the labels made from it match an independent Node implementation', () => {
  const { key, followLabel, pathKey, name } = fixture.route;
  assert.deepEqual(routeKey(fixture.route), { key, followLabel, pathKey, name });
  assert.deepEqual(
    execFileSync(binary, ['golden-route'], { encoding: 'utf8', timeout: 10000 }).trim().split('\n'),
    [key, String(followLabel), pathKey, String(name)],
  );
});
test('Radio version 3 Open mode chains are the published derivation', () => {
  const key = Buffer.from('reaper-v3 open', 'ascii');
  const open = fixture.vectors.find(vector => vector.name === 'open-mode');
  assert.equal(label(key, 'relay').toString('hex'), open?.relayChain);
  assert.equal(label(key, 'team').toString('hex'), open?.teamChain);
  assert.equal(label(key, 'cover').toString('hex'), open?.cover);
});
test('Radio version 3 firmware codec produces the frozen vectors', () => {
  const lines = execFileSync(binary, ['golden'], { encoding: 'utf8', timeout: 10000 })
    .trim()
    .split('\n');
  assert.deepEqual(
    lines,
    fixture.vectors.map(vector => vector.frame),
  );
});
test('Epoch proof vectors match an independent Node implementation', () => {
  let proof: Uint8Array = Buffer.from(fixture.proofChain.seed, 'hex');
  for (const expected of fixture.proofChain.proofs) {
    assert.equal(Buffer.from(proof).toString('hex'), expected);
    proof = previousProof(proof);
  }
  for (const vector of fixture.proofFrames) assert.equal(proofFrame(vector), vector.frame);
});
test('Epoch proof firmware code produces the frozen vectors', () => {
  const lines = execFileSync(binary, ['golden-proof'], { encoding: 'utf8', timeout: 10000 })
    .trim()
    .split('\n');
  assert.deepEqual(lines, [
    ...fixture.proofChain.proofs,
    ...fixture.proofFrames.map(vector => vector.frame),
  ]);
});
for (const [scenario, description] of Object.entries({
  proofchain: 'proofs walk one way only, to exactly the proof a radio holds',
  window:
    'forwards a window of epochs without moving state, and only a team tag moves a member forward',
  proofframe: 'proof frames need only the relay key, and every bit but current hops is covered',
  budget: 'bounds hashing from unauthenticated epochs while honest traffic stays free',
  hmac: 'host HMAC matches the RFC 4231 vector',
  roundtrip: 'round trips maximum fragments and ACKs without exposing the sender',
  relay: 'lets a relay forward without the team key, and team members reject a relay-key forgery',
  keys: 'separates epochs and chains',
  tamper: 'rejects every changed bit, leaving only current hops changeable within the limit',
  route:
    'keeps route notes to this network, lets a relay replace one, and refuses any other change',
  malformed: 'rejects truncation and invalid fields without publishing partial output',
  link: 'keeps relays from reading or originating, and team members from forwarding forgeries',
})) {
  test(`Radio version 3 ${description}`, () => {
    assert.equal(
      execFileSync(binary, [scenario], { encoding: 'utf8', timeout: 30000 }).trim(),
      `ok ${scenario}`,
    );
  });
}
