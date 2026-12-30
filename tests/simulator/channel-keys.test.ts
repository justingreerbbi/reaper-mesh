import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKey, needsCode } from '../../agents/web/channel-keys.ts';
import { ENCRYPTION_POLICY_KEY, EncryptionVault } from '../../agents/web/encryption.ts';
import { memoryStore } from './public-key.ts';

test('a channel whose key is gone needs its code, not a key made here', () => {
  const store = memoryStore();
  store.setItem(ENCRYPTION_POLICY_KEY, JSON.stringify({ version: 1, required: [5] }));
  const vault = new EncryptionVault(store);
  assert.equal(needsCode(5, vault), true);
  assert.throws(() => createKey(5, vault), /Scan its QR code/);
  assert.equal(vault.hasKey(5), false);

  const team = new EncryptionVault(memoryStore());
  team.generate(5);
  vault.importBundle(team.exportBundle(5), 5);
  assert.equal(needsCode(5, vault), false);
});

test('a new channel is given a key', () => {
  const vault = new EncryptionVault(memoryStore());
  assert.equal(needsCode(6, vault), false);
  createKey(6, vault);
  assert.ok(vault.isRequired(6));
});
