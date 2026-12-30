// Places saved in the browser are locked with the app PIN (D82).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrivateVault } from '../../agents/web/private-crypto.ts';
import { PLACE_KEYS, SealedStorage } from '../../agents/web/sealed-storage.ts';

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
const MAP = `${PLACE_KEYS[0]}demo`;
const open = (storage: MemoryStorage) => {
  const vault = new PrivateVault(storage);
  return { vault, places: new SealedStorage(storage, vault) };
};

test('places are readable only without a PIN or once unlocked', () => {
  const storage = new MemoryStorage();
  const { vault, places } = open(storage);
  places.setItem(MAP, 'cabin');
  storage.setItem('reaper-mesh.preferences.v1', 'other');
  assert.equal(storage.getItem(MAP), 'cabin');
  vault.unlock('1234');
  places.settle();
  assert.ok(!storage.getItem(MAP)!.includes('cabin'));
  assert.equal(storage.getItem('reaper-mesh.preferences.v1'), 'other');
  assert.equal(places.getItem(MAP), 'cabin');

  const later = open(storage);
  let reloads = 0;
  later.places.onOpen(() => reloads++);
  assert.equal(later.places.getItem(MAP), null);
  assert.throws(() => later.places.setItem(MAP, 'nothing'), /Unlock/i);
  later.places.settle();
  assert.equal(reloads, 0);
  later.vault.unlock('1234');
  later.places.settle();
  assert.equal(reloads, 1);
  assert.equal(later.places.getItem(MAP), 'cabin');

  later.vault.unprotect();
  later.places.settle();
  assert.equal(storage.getItem(MAP), 'cabin');
});

test('one saved item can not stand in for another', () => {
  const storage = new MemoryStorage();
  const { vault, places } = open(storage);
  vault.unlock('1234');
  places.setItem(MAP, 'cabin');
  storage.setItem(`${PLACE_KEYS[1]}x`, storage.getItem(MAP)!);
  assert.equal(places.getItem(`${PLACE_KEYS[1]}x`), null);
});
