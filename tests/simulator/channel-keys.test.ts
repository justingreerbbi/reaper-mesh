import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKey, needsCode } from '../../agents/web/channel-keys.ts';
import { ClearTextGuard } from '../../agents/web/clear-text.ts';
import { EncryptionVault } from '../../agents/web/encryption.ts';

function setup() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  return { vault: new EncryptionVault(storage), guard: new ClearTextGuard(storage) };
}

test('a channel other people encrypt needs their code, not a key made here', () => {
  const { vault, guard } = setup();
  guard.sawEncrypted(5);
  assert.equal(needsCode(5, vault, guard), true);
  assert.throws(() => createKey(5, vault, guard), /Scan its QR code/);
  // Choosing to send unencrypted doesn't change what other people use.
  guard.allow(5);
  assert.throws(() => createKey(5, vault, guard), /Scan its QR code/);
  assert.equal(vault.hasKey(5), false);

  const team = setup().vault;
  team.generate(5);
  vault.importBundle(team.exportBundle(5), 5);
  assert.equal(needsCode(5, vault, guard), false);
});

test('a channel with no sign of encryption, and Public always, can be given a key', () => {
  const { vault, guard } = setup();
  assert.equal(needsCode(6, vault, guard), false);
  createKey(6, vault, guard);
  assert.ok(vault.isRequired(6));
  guard.sawEncrypted(0);
  assert.equal(needsCode(0, vault, guard), false);
  createKey(0, vault, guard);
  assert.ok(vault.isRequired(0));
  assert.equal(guard.encryptedByOthers(0), false);
});
