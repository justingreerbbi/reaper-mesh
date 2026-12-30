import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLEAR_TEXT_KEY, ClearTextGuard } from '../../agents/web/clear-text.ts';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

test('an encrypted channel stays blocked after its messages are gone and the page reloads', () => {
  const storage = new MemoryStorage();
  const guard = new ClearTextGuard(storage);
  assert.equal(guard.blocked(3, false), false);
  guard.sawEncrypted(3);
  const reloaded = new ClearTextGuard(storage);
  assert.equal(reloaded.blocked(3, false), true);
  assert.equal(reloaded.blocked(3, true), false);
  assert.equal(reloaded.blocked(4, false), false);
});

test('choosing to send unencrypted holds against later traffic, and removing a key blocks again', () => {
  const storage = new MemoryStorage();
  const guard = new ClearTextGuard(storage);
  guard.sawEncrypted(0);
  guard.allow(0);
  guard.sawEncrypted(0);
  assert.equal(new ClearTextGuard(storage).blocked(0, false), false);
  guard.keyRemoved(0);
  assert.equal(guard.blocked(0, false), true);
  guard.clear(0);
  assert.equal(new ClearTextGuard(storage).blocked(0, false), false);
});

test('damaged or read-only storage never lifts the block in this page', () => {
  const storage = new MemoryStorage();
  storage.setItem(CLEAR_TEXT_KEY, '{nope');
  const guard = new ClearTextGuard(storage, () => false);
  guard.sawEncrypted(1);
  assert.equal(guard.blocked(1, false), true);
  assert.equal(storage.getItem(CLEAR_TEXT_KEY), '{nope');
});

test('a channel nobody said is open needs confirming once, and encrypted traffic overrules that', () => {
  const storage = new MemoryStorage();
  const guard = new ClearTextGuard(storage);
  assert.equal(guard.unconfirmed(0, false), false);
  assert.equal(guard.unconfirmed(7, true), false);
  assert.equal(guard.unconfirmed(7, false), true);
  guard.allow(7);
  const reloaded = new ClearTextGuard(storage);
  assert.equal(reloaded.unconfirmed(7, false), false);
  assert.equal(reloaded.encryptedByOthers(7), false);
  // Knowing a channel was open is not a choice to talk over people who encrypt it.
  reloaded.sawEncrypted(7);
  assert.equal(reloaded.blocked(7, false), true);
  reloaded.allow(7);
  reloaded.sawEncrypted(7);
  assert.equal(reloaded.blocked(7, false), false);
  assert.equal(reloaded.encryptedByOthers(7), true);
});
