import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EncryptionVault,
  ENCRYPTION_VAULT_KEY,
  ENCRYPTION_POLICY_KEY,
  MAX_KEYS,
  parseKeyBundle,
} from '../../agents/web/encryption.ts';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

/** A new key for a channel as an earlier version made it when replacing one: with a higher number. */
function numberedKey(channel: number, epoch: number) {
  const maker = new EncryptionVault(new MemoryStorage());
  maker.generate(channel);
  const json = Buffer.from(maker.exportBundle(channel).slice(7), 'base64url').toString();
  return `RMKEY1.${Buffer.from(JSON.stringify({ ...JSON.parse(json), epoch })).toString('base64url')}`;
}

test('encrypted channel vault protects keys and transfers a usable shared key', () => {
  const leftStorage = new MemoryStorage();
  const left = new EncryptionVault(leftStorage);
  left.unlock('correct horse battery', 'correct horse battery');
  left.generate(2);
  const rawVault = leftStorage.getItem(ENCRYPTION_VAULT_KEY)!;
  assert.ok(!rawVault.includes('keyHex'));
  assert.ok(!rawVault.includes('"key":"'));
  assert.deepEqual(JSON.parse(leftStorage.getItem(ENCRYPTION_POLICY_KEY)!).required, [2]);

  const bundle = left.exportBundle(2);
  const right = new EncryptionVault(new MemoryStorage());
  right.unlock('another secure passphrase', 'another secure passphrase');
  right.importBundle(bundle, 2);
  const message = left.encrypt('hello mesh 📻', 2, 'heltec-001122334455', 'broadcast');
  assert.equal(
    right.decrypt(message, 2, 'node-0000001122334455', 'broadcast', 'rx-1').text,
    'hello mesh 📻',
  );
  assert.equal(
    right.decrypt(message, 2, 'node-0000001122334455', 'broadcast', 'rx-1').text,
    'hello mesh 📻',
  );
  assert.equal(
    right.decrypt(message, 2, 'node-0000001122334455', 'broadcast', 'rx-2').state,
    'replay',
  );
  assert.equal(right.decrypt(message, 1, 'node-0000001122334455', 'broadcast').state, 'invalid');
  assert.equal(right.decrypt(message, 2, 'node-abcdefabcdef', 'broadcast').state, 'invalid');
  const damaged = message.slice();
  damaged[damaged.length - 1] ^= 1;
  assert.equal(right.decrypt(damaged, 2, 'node-0000001122334455', 'broadcast').state, 'invalid');
});

test('vault is locked after reload, wrong passphrases fail, and plaintext policy fails closed', () => {
  const storage = new MemoryStorage();
  const first = new EncryptionVault(storage);
  first.unlock('correct horse battery', 'correct horse battery');
  first.generate(0);
  const envelope = first.encrypt('secret', 0, 'node-A', 'broadcast');
  first.lock();
  const reloaded = new EncryptionVault(storage);
  assert.equal(reloaded.decrypt(envelope, 0, 'node-A', 'broadcast').state, 'locked');
  assert.throws(
    () => reloaded.encrypt('still requires key', 0, 'node-A', 'broadcast'),
    /Unlock the local encryption vault/,
  );
  assert.throws(() => reloaded.unlock('wrong passphrase value'), /Incorrect passphrase/);
  reloaded.unlock('correct horse battery');
  assert.equal(reloaded.decrypt(envelope, 0, 'node-A', 'broadcast').text, 'secret');
  assert.ok(reloaded.isRequired(0));
});

const allowUnencrypted = (storage: MemoryStorage) =>
  storage.setItem(ENCRYPTION_POLICY_KEY, JSON.stringify({ version: 1, required: [] }));
const savedPolicy = (storage: MemoryStorage) =>
  JSON.parse(storage.getItem(ENCRYPTION_POLICY_KEY)!).required;
const isEnvelope = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, 3)) === 'RME';

test('a channel an earlier version let send unencrypted is encrypted again once its key loads', () => {
  for (const pin of [false, true]) {
    const storage = new MemoryStorage();
    const vault = new EncryptionVault(storage);
    if (pin) vault.setPin('1234', '1234');
    vault.generate(5);
    allowUnencrypted(storage);
    const reloaded = new EncryptionVault(storage);
    if (pin) {
      assert.equal(reloaded.isRequired(5), false);
      reloaded.unlock('1234');
    }
    assert.ok(reloaded.isRequired(5));
    assert.ok(isEnvelope(reloaded.encrypt('hello', 5, 'node-A', 'broadcast')));
    // Saved, so a locked vault knows it too.
    assert.deepEqual(savedPolicy(storage), [5]);
  }
});

test('the vault opens and still requires encryption when that cannot be saved', () => {
  const storage = new MemoryStorage();
  new EncryptionVault(storage).generate(5);
  allowUnencrypted(storage);
  assert.ok(new EncryptionVault(storage, () => false).isRequired(5));
  assert.deepEqual(savedPolicy(storage), []);
  const full = {
    getItem: (key: string) => storage.getItem(key),
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.ok(new EncryptionVault(full).isRequired(5));
  assert.deepEqual(savedPolicy(storage), []);
});

test('Public with a key keeps the choice it had, and a reset lets it send again', () => {
  for (const encrypted of [true, false]) {
    const storage = new MemoryStorage();
    new EncryptionVault(storage).generate(0);
    if (!encrypted) allowUnencrypted(storage);
    const vault = new EncryptionVault(storage);
    assert.ok(vault.hasKey(0));
    assert.equal(vault.isRequired(0), encrypted);
    assert.equal(isEnvelope(vault.encrypt('hello', 0, 'node-A', 'broadcast')), encrypted);
    vault.reset(0);
    const reset = new EncryptionVault(storage);
    assert.equal(reset.hasKey(0), false);
    assert.equal(reset.isRequired(0), false);
    assert.equal(
      new TextDecoder().decode(reset.encrypt('hello', 0, 'node-A', 'broadcast')),
      'hello',
    );
  }
});

test('keys past the old limit of 64 still load, with or without a PIN', () => {
  for (const pin of [false, true]) {
    const storage = new MemoryStorage();
    const vault = new EncryptionVault(storage);
    if (pin) vault.setPin('1234', '1234');
    for (let i = 1; i <= 70; i++) vault.importBundle(numberedKey(1, i), 1);
    const bundle = vault.exportBundle(1);
    const reloaded = new EncryptionVault(storage);
    if (pin) reloaded.unlock('1234');
    assert.equal(reloaded.exportBundle(1), bundle);
  }
});

test('a full key store gives up the oldest replaced keys and never a current one', () => {
  const storage = new MemoryStorage();
  const vault = new EncryptionVault(storage);
  vault.generate(7);
  const quiet = vault.exportBundle(7);
  vault.generate(1);
  const oldest = vault.encrypt('first', 1, 'node-A', 'broadcast');
  for (let i = 0; i < MAX_KEYS; i++) vault.importBundle(numberedKey(1, i + 2), 1);
  const reloaded = new EncryptionVault(storage);
  assert.equal(reloaded.exportBundle(7), quiet);
  assert.equal(reloaded.exportBundle(1), vault.exportBundle(1));
  assert.equal(JSON.parse(storage.getItem(ENCRYPTION_VAULT_KEY)!).record.keys.length, MAX_KEYS);
  assert.equal(reloaded.decrypt(oldest, 1, 'node-A', 'broadcast').state, 'key-needed');
});

test("a channel's key is never replaced, and one made after removing it starts over", () => {
  const vault = new EncryptionVault(new MemoryStorage());
  vault.generate(3);
  const key = vault.exportBundle(3);
  assert.equal(parseKeyBundle(key).epoch, 1);
  assert.throws(() => vault.generate(3), /already has a key/);
  assert.equal(vault.exportBundle(3), key);
  vault.reset(3);
  vault.generate(3);
  assert.notEqual(vault.exportBundle(3), key);
  assert.equal(parseKeyBundle(vault.exportBundle(3)).epoch, 1);
});

test('a channel whose key an earlier version replaced still reads, sends and shares', () => {
  const storage = new MemoryStorage();
  const first = numberedKey(3, 1);
  const second = numberedKey(3, 2);
  const vault = new EncryptionVault(storage);
  vault.importBundle(first, 3);
  const old = vault.encrypt('old', 3, 'node-A', 'broadcast');
  vault.importBundle(second, 3);
  const reloaded = new EncryptionVault(storage);
  assert.equal(reloaded.exportBundle(3), second);
  assert.throws(() => reloaded.generate(3), /already has a key/);
  assert.equal(reloaded.decrypt(old, 3, 'node-A', 'broadcast').text, 'old');
  const peer = new EncryptionVault(new MemoryStorage());
  peer.importBundle(reloaded.exportBundle(3), 3);
  const sent = reloaded.encrypt('new', 3, 'node-A', 'broadcast');
  assert.equal(peer.decrypt(sent, 3, 'node-A', 'broadcast').text, 'new');
  const reply = peer.encrypt('reply', 3, 'node-B', 'broadcast');
  assert.equal(reloaded.decrypt(reply, 3, 'node-B', 'broadcast').text, 'reply');
});

test('a scanned code replaces a wrong key only when asked, and then both sides can talk', () => {
  for (const pin of [false, true]) {
    const team = new EncryptionVault(new MemoryStorage());
    team.generate(3);
    const code = team.exportBundle(3);
    const storage = new MemoryStorage();
    const vault = new EncryptionVault(storage);
    if (pin) vault.setPin('1234', '1234');
    assert.equal(vault.keyMatch(code, 3), 'none');
    vault.generate(3);
    const wrong = vault.exportBundle(3);
    const mine = vault.encrypt('mine', 3, 'node-A', 'broadcast');

    // Both are number 1, so only the key itself tells them apart.
    assert.equal(vault.keyMatch(code, 3), 'different');
    const before = storage.getItem(ENCRYPTION_VAULT_KEY);
    assert.throws(() => vault.importBundle(code, 3), /different key/);
    assert.equal(vault.exportBundle(3), wrong);
    assert.equal(storage.getItem(ENCRYPTION_VAULT_KEY), before);

    vault.importBundle(code, 3, true);
    const reloaded = new EncryptionVault(storage);
    if (pin) reloaded.unlock('1234');
    for (const each of [vault, reloaded]) {
      assert.equal(each.exportBundle(3), code);
      assert.equal(each.keyMatch(code, 3), 'same');
      const sent = each.encrypt('to team', 3, 'node-A', 'broadcast');
      assert.equal(team.decrypt(sent, 3, 'node-A', 'broadcast').text, 'to team');
      const heard = team.encrypt('from team', 3, 'node-B', 'broadcast');
      assert.equal(each.decrypt(heard, 3, 'node-B', 'broadcast').text, 'from team');
      assert.equal(each.decrypt(mine, 3, 'node-A', 'broadcast').text, 'mine');
    }
    // The same code again changes nothing, and other channels keep their keys.
    reloaded.generate(4);
    const other = reloaded.exportBundle(4);
    reloaded.importBundle(code, 3);
    assert.equal(reloaded.exportBundle(3), code);
    assert.equal(reloaded.exportBundle(4), other);
  }
});

test('an older code never takes over from a newer key unless asked', () => {
  const storage = new MemoryStorage();
  const vault = new EncryptionVault(storage);
  const [first, second, third] = [1, 2, 3].map(epoch => numberedKey(3, epoch));
  vault.importBundle(first, 3);
  assert.equal(vault.keyMatch(second, 3), 'newer');
  vault.importBundle(second, 3);
  assert.equal(vault.keyMatch(first, 3), 'older');
  assert.throws(() => vault.importBundle(first, 3), /different key/);
  assert.equal(new EncryptionVault(storage).exportBundle(3), second);
  // The way back for someone whose earlier version replaced the key for them alone.
  vault.importBundle(first, 3, true);
  assert.equal(new EncryptionVault(storage).exportBundle(3), first);
  vault.importBundle(third, 3);
  assert.equal(new EncryptionVault(storage).exportBundle(3), third);
});

test('a full key store keeps a chosen key even when a replaced one has a higher number', () => {
  const vault = new EncryptionVault(new MemoryStorage());
  const chosen = numberedKey(1, 1);
  vault.importBundle(numberedKey(1, 9), 1);
  vault.importBundle(chosen, 1, true);
  for (let i = 2; i <= MAX_KEYS; i++) vault.generate(i);
  assert.equal(vault.exportBundle(1), chosen);
  assert.equal(vault.hasKey(MAX_KEYS), true);
});

test('a key code holding no key is refused in plain words', () => {
  assert.throws(() => parseKeyBundle('RMKEY1.bnVsbA'), /^Error: Key transfer/);
});
