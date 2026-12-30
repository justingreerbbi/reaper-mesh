import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChannelCode, planJoin, shareCodeFor } from '../../agents/web/channel-codes.ts';
import { createKey } from '../../agents/web/channel-keys.ts';
import { privacyText } from '../../agents/web/conversations.ts';
import { ENCRYPTION_VAULT_KEY, EncryptionVault } from '../../agents/web/encryption.ts';
import { isPublic } from '../../agents/web/public-open.ts';
import { SendRules } from '../../agents/web/send-rules.ts';
import { memoryStore, savePublicKey } from './public-key.ts';

const ME = 'node-0000000000000001';
const PEER = 'node-0000000000000002';
const TEAM = 0x9c41e2a7;

/** The app as it opens on what a store holds, as after a restart. */
function open(store = memoryStore()) {
  const vault = new EncryptionVault(store);
  return { store, vault, rules: new SendRules(vault) };
}

test('only Public itself is open, not direct messages sent over it', () => {
  assert.equal(isPublic('broadcast', 0), true);
  assert.equal(isPublic(undefined, 0), true);
  assert.equal(isPublic(PEER, 0), false);
  assert.equal(isPublic('broadcast', TEAM), false);
});

test('Public always sends in the clear, without asking', () => {
  const { rules } = open();
  assert.equal(rules.encrypts('broadcast', 0), false);
  assert.equal(rules.needsKey('broadcast', 0), false);
});

test('no key for Public can be made, taken in, given out or used', () => {
  const { store, vault } = open();
  const code = savePublicKey(memoryStore());
  assert.throws(() => vault.generate(0), /open to everyone/);
  assert.throws(() => createKey(0, vault), /open to everyone/);
  assert.throws(() => vault.importBundle(code, 0), /open to everyone/);
  assert.throws(() => vault.importBundle(code, 0, true), /open to everyone/);
  assert.throws(() => parseChannelCode(code), /key for Public/);
  assert.throws(
    () => planJoin({ id: 0, name: null, keyOnly: true }, [{ slot: 0, id: 0, name: 'Public' }]),
    /key for Public/,
  );
  assert.equal(vault.hasKey(0), false);

  savePublicKey(store);
  const old = open(store).vault;
  assert.equal(old.hasKey(0), false);
  assert.throws(() => old.exportBundle(0), /open to everyone/);
  assert.equal(shareCodeFor({ id: 0, name: 'Public' }, old), null);
});

test('direct messages have keys of their own, whatever is saved for Public', () => {
  const store = memoryStore();
  savePublicKey(store);
  for (const app of [open(store), open()]) {
    for (const channel of [0, TEAM]) {
      assert.equal(app.rules.encrypts(PEER, channel), true);
      assert.equal(app.rules.needsKey(PEER, channel), false);
      assert.equal(app.rules.canSendAgain({ destination: PEER, channel }), true);
    }
  }
});

test('a saved Public key changes nothing, and is not erased', () => {
  const store = memoryStore();
  savePublicKey(store);
  const saved = store.getItem(ENCRYPTION_VAULT_KEY)!;
  const app = open(store);
  assert.equal(app.vault.isRequired(0), false);
  assert.deepEqual(app.vault.requiredChannels, []);
  assert.equal(app.rules.encrypts('broadcast', 0), false);
  assert.equal(app.rules.needsKey('broadcast', 0), false);
  assert.equal(app.rules.canSendAgain({ destination: 'broadcast', channel: 0 }), true);
  app.vault.generate(TEAM);
  const kept = JSON.parse(store.getItem(ENCRYPTION_VAULT_KEY)!).record.keys;
  assert.deepEqual(kept[0], JSON.parse(saved).record.keys[0]);
});

test('a message that was encrypted is never offered again in the clear', () => {
  const store = memoryStore();
  const { rules, vault } = open(store);
  const encrypted = { channel: 0, payloadHex: '00' };
  assert.equal(rules.canSendAgain({ ...encrypted, destination: 'broadcast' }), false);
  assert.equal(rules.canSendAgain({ destination: 'broadcast', channel: 0 }), true);
  assert.equal(rules.canSendAgain({ ...encrypted, destination: PEER }), true);
  vault.generate(TEAM);
  assert.equal(
    rules.canSendAgain({ channel: TEAM, payloadHex: '00', destination: 'broadcast' }),
    true,
  );
});

test('a signed message on Public was never private, so it can go again', () => {
  const { rules } = open();
  const signed = { destination: 'broadcast', channel: 0, payloadHex: '524d450581' };
  assert.equal(rules.canSendAgain(signed), true);
});

test('nothing goes out on a private channel without its key, and there is no way past that', () => {
  const { store, rules, vault } = open();
  assert.equal(rules.encrypts('broadcast', TEAM), false);
  assert.equal(rules.needsKey('broadcast', TEAM), true);
  assert.equal(shareCodeFor({ id: TEAM, name: 'Team' }, vault), null);
  vault.generate(TEAM);
  assert.equal(rules.encrypts('broadcast', TEAM), true);
  assert.equal(rules.needsKey('broadcast', TEAM), false);
  // With the app locked, the PIN is what's missing and not a code.
  vault.setPin('1234', '1234');
  assert.equal(open(store).rules.needsKey('broadcast', TEAM), false);
});

test('Public says plainly who can read it', () => {
  const open = { self: false, hasKey: false, open: true };
  assert.equal(privacyText(open), 'Open: anyone nearby can read this');
  assert.equal(privacyText({ ...open, team: 'Ridge' }), 'Open: everyone on Ridge can read this');
});
