import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearLocalAppData, eraseLocalData, WIPE_SIGNAL } from '../../agents/web/local-data.ts';
class MemoryStorage {
  values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}
test('wipe removes every app namespace key without skipping shifted indexes', () => {
  const storage = new MemoryStorage();
  for (const key of [
    'crypto-vault.v1',
    'crypto-policy.v1',
    'app-access.v1',
    'usb-recovery.v1',
    'message-ui.v1',
    'future-setting',
  ])
    storage.values.set('reaper-mesh.' + key, 'private');
  storage.values.set('other-app', 'keep');
  storage.values.set(WIPE_SIGNAL, 'signal');
  clearLocalAppData(storage, true);
  assert.deepEqual([...storage.values.keys()], ['other-app', WIPE_SIGNAL]);
  clearLocalAppData(storage);
  assert.deepEqual([...storage.values.keys()], ['other-app']);
  clearLocalAppData(storage);
  assert.equal(storage.length, 1);
});
test('wipe reports deletion failures and never claims success', () => {
  const storage = new MemoryStorage();
  storage.values.set('reaper-mesh.crypto-vault.v1', 'private');
  storage.removeItem = () => {
    throw Error('blocked');
  };
  assert.throws(() => clearLocalAppData(storage), /blocked/);
  storage.removeItem = () => {};
  assert.throws(() => clearLocalAppData(storage), /could not be removed/);
});

test('an interrupted wipe keeps its marker until everything is gone, so it can be finished', async () => {
  const local = new MemoryStorage(),
    session = new MemoryStorage();
  local.values.set(WIPE_SIGNAL, 'signal');
  local.values.set('reaper-mesh.crypto-vault.v1', 'private');
  // Another tab still holds the lock: nothing is claimed, and the marker stays.
  const held = { request: async () => Promise.reject(new Error('timed out')) };
  const deleteDatabase = async () => {};
  await assert.rejects(
    eraseLocalData({ local, session, locks: held as never, deleteDatabase }),
    /timed out/,
  );
  assert.equal(local.values.has(WIPE_SIGNAL), true);
  // The retired database can't be deleted yet: the same.
  await assert.rejects(
    eraseLocalData({
      local,
      session,
      deleteDatabase: async () => Promise.reject(new Error('blocked')),
    }),
    /blocked/,
  );
  assert.deepEqual([...local.values.keys()], [WIPE_SIGNAL]);
  // The next load finishes it.
  await eraseLocalData({ local, session, deleteDatabase });
  assert.equal(local.values.size, 0);
});
