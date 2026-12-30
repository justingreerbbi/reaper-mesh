import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCode, formatInvite, parseInvite } from '../../agents/web/channel-invite.ts';
import { EncryptionVault } from '../../agents/web/encryption.ts';
import {
  MAX_CHANNEL_TEXT_BYTES,
  parseChannelEnvelope,
} from '../../packages/protocol/channel-message.ts';
import { isChannelPayload } from '../../packages/protocol/encrypted-message.ts';
import { parseKeyBundle } from '../../agents/web/encryption.ts';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}
const encode = (value: unknown) =>
  'RMCH1.' + Buffer.from(JSON.stringify(value)).toString('base64url');

test('channel invites round-trip an ID and name and reject malformed bundles', () => {
  const invite = formatInvite({ id: 0x9c41e2a7, name: 'Ridge' });
  assert.match(invite, /^RMCH1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(parseInvite(`  ${invite}\n`), { id: 0x9c41e2a7, name: 'Ridge' });
  // Channels converted from slot numbers can be shared too; unknown fields are ignored.
  assert.deepEqual(parseInvite(encode({ format: 'RMCH1', id: '00000001', name: 'Camp', x: 1 })), {
    id: 1,
    name: 'Camp',
  });
  for (const bad of [
    'RMKEY1.abc',
    'RMCH1.',
    'RMCH1.not base64',
    encode({ format: 'RMCH2', id: '9c41e2a7', name: 'Ridge' }),
    encode({ format: 'RMCH1', id: '00000000', name: 'Public' }),
    encode({ format: 'RMCH1', id: 'ffffffff', name: 'Ridge' }),
    encode({ format: 'RMCH1', id: '9C41E2A7', name: 'Ridge' }),
    encode({ format: 'RMCH1', id: 9, name: 'Ridge' }),
    encode({ format: 'RMCH1', id: '9c41e2a7', name: 'TooLongName' }),
    encode({ format: 'RMCH1', id: '9c41e2a7', name: 'Ridge', key: 'secret' }),
    'RMCH1.' + 'A'.repeat(5000),
  ])
    assert.throws(() => parseInvite(bad));
  assert.throws(() => formatInvite({ id: 0, name: 'Public' }));
});

test('an encrypted invite carries the key so another agent decrypts on the same channel ID', () => {
  const channel = 0x9c41e2a7;
  const left = new EncryptionVault(new MemoryStorage());
  left.generate(channel);
  const invite = parseInvite(
    formatInvite({ id: channel, name: 'Ridge', key: left.exportBundle(channel) }),
  );
  const right = new EncryptionVault(new MemoryStorage());
  right.importBundle(invite.key!, invite.id);
  assert.ok(right.isRequired(channel));

  const envelope = left.encrypt('ridge check', channel, 'node-0000001122334455');
  // RME4 names the key and nothing else. The channel is only in the radio's own hidden header.
  assert.deepEqual([...envelope.subarray(0, 4)], [0x52, 0x4d, 0x45, 0x04]);
  assert.equal(
    parseChannelEnvelope(envelope)?.keyId,
    parseKeyBundle(invite.key!).keyId.slice(0, 8),
  );
  assert.ok(isChannelPayload(envelope, channel));
  assert.equal(
    right.decrypt(envelope, channel, 'node-0000001122334455', 'broadcast').text,
    'ridge check',
  );
  const second = new EncryptionVault(new MemoryStorage());
  second.importBundle(invite.key!, invite.id);
  second.generate(1);
  assert.equal(
    second.decrypt(envelope, 1, 'node-0000001122334455', 'broadcast').state,
    'key-needed',
  );
  const rme1 = envelope.slice();
  rme1[3] = 1;
  assert.ok(!isChannelPayload(rme1, channel));
  assert.equal(
    right.decrypt(rme1, channel, 'node-0000001122334455', 'broadcast').state,
    'unsupported',
  );
  const me = 'node-0000001122334455';
  const sign = () => new Uint8Array(64);
  const longest = 'x'.repeat(MAX_CHANNEL_TEXT_BYTES);
  assert.equal(left.encrypt(longest, channel, me, sign).length, 1024);
  assert.throws(() => left.encrypt(`${longest}x`, channel, me, sign), /1–907/);
});

test('resetting a channel deletes its keys and requirement and leaves other channels alone', () => {
  const vault = new EncryptionVault(new MemoryStorage());
  // A key an earlier version replaced is kept beside the newer one, and both go.
  const [older, newer] = [1, 2].map(epoch => {
    const maker = new EncryptionVault(new MemoryStorage());
    maker.generate(5);
    const json = Buffer.from(maker.exportBundle(5).slice(7), 'base64url').toString();
    return `RMKEY1.${Buffer.from(JSON.stringify({ ...JSON.parse(json), epoch })).toString('base64url')}`;
  });
  vault.importBundle(older, 5);
  vault.importBundle(newer, 5);
  vault.generate(0x9c41e2a7);
  const saved = vault.encrypt('old', 5, 'node-0000001122334455');
  vault.reset(5);
  assert.equal(vault.hasKey(5), false);
  assert.equal(vault.isRequired(5), false);
  assert.equal(vault.hasKey(0x9c41e2a7), true);
  assert.equal(vault.isRequired(0x9c41e2a7), true);
  assert.equal(vault.decrypt(saved, 5, 'node-0000001122334455', 'broadcast').state, 'key-needed');
  assert.throws(() => vault.encrypt('plain', 5, 'node-0000001122334455'), /key/);
});

test('a code is found inside a message or broken over lines, and only when it is whole', () => {
  const vault = new EncryptionVault(new MemoryStorage());
  vault.generate(77);
  const code = formatInvite({ id: 77, name: 'Ridge', key: vault.exportBundle(77) });
  assert.equal(findCode(`  ${code}\n`), code);
  assert.equal(findCode(`Here it is: ${code}. See you at 5`), code);
  assert.equal(findCode(`${code} thanks`), code);
  assert.equal(findCode(`> ${code.replace(/(.{40})/g, '$1\r\n')}\nBye`), code);
  const cut = code.slice(0, -9);
  assert.equal(findCode(cut), cut);
  assert.throws(() => parseInvite(findCode(cut)));
  assert.equal(findCode(' hello '), 'hello');
});
