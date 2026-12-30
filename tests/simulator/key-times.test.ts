// Which unencrypted messages a channel's key hides: those that came after it, not those already read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY_TIMES_KEY, KeyTimes } from '../../agents/web/key-times.ts';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

test('messages from before a key stay readable, and later ones do not', () => {
  const store = new MemoryStorage();
  const times = new KeyTimes(store);
  times.observe([], 1000);
  times.observe([5], 2000);
  assert.equal(times.before(5, true, 1500), true);
  assert.equal(times.before(5, true, undefined), true, 'here before times were kept');
  assert.equal(times.before(5, true, 2000), false);
  assert.equal(times.before(5, false, undefined), false, 'no record of it');
  // A reload keeps the time, and seeing the key again doesn't move it.
  const later = new KeyTimes(store);
  later.observe([5], 9000);
  assert.equal(later.before(5, true, 3000), false);
  assert.equal(later.before(5, true, 1500), true);
});

test('keys that were here before this was kept trust nothing unencrypted', () => {
  const times = new KeyTimes(new MemoryStorage());
  times.observe([5], 2000);
  assert.equal(times.before(5, true, 1500), false);
  assert.equal(times.before(5, true, undefined), false);
});

test('removing a key and adding another starts over', () => {
  const times = new KeyTimes(new MemoryStorage());
  times.observe([], 1);
  times.observe([5], 1000);
  times.observe([], 2000);
  times.observe([5], 3000);
  assert.equal(times.before(5, true, 2500), true);
});

test('damaged storage trusts nothing, and a read-only tab saves nothing', () => {
  const store = new MemoryStorage();
  store.setItem(KEY_TIMES_KEY, '{');
  const times = new KeyTimes(store, () => false);
  times.observe([5], 1000);
  assert.equal(times.before(5, true, 500), false);
  assert.equal(store.getItem(KEY_TIMES_KEY), '{');
});
