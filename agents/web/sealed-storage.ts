/**
 * Browser storage for places: the map, recorded tracks, field tests and where nodes were heard. With an
 * app PIN set, everything written through it is sealed with the key that the PIN protects, like the
 * private messages are (D82). Without a PIN it is stored as it is.
 */
import type { PrivateVault } from './private-crypto.ts';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>;
const SEALED = 'sealed1.';
/** Everything that says where someone is or was. */
export const PLACE_KEYS = [
  'reaper-mesh.map-workspace.',
  'reaper-mesh.track.',
  'reaper-mesh.field-test.',
  'reaper-mesh.nodes.',
  'reaper-mesh.nodes-forgotten.',
];

export class SealedStorage {
  #store: Store;
  #vault: Pick<PrivateVault, 'protected' | 'unlocked' | 'sealText' | 'openText'>;
  #reloads: (() => void)[] = [];
  /** Something was asked for while the app was locked, so whoever asked has to read it again. */
  #blocked = false;

  constructor(
    store: Store,
    vault: Pick<PrivateVault, 'protected' | 'unlocked' | 'sealText' | 'openText'>,
  ) {
    this.#store = store;
    this.#vault = vault;
  }
  getItem(key: string) {
    const raw = this.#store.getItem(key);
    if (!raw?.startsWith(SEALED)) return raw;
    if (!this.#vault.unlocked) {
      this.#blocked = true;
      return null;
    }
    try {
      return this.#vault.openText(key, raw.slice(SEALED.length));
    } catch {
      return null; // The key it was sealed with is gone, for someone who started over.
    }
  }
  /** Throws while the app is locked, so nothing is written readable or over what can't be read. */
  setItem(key: string, value: string) {
    this.#store.setItem(
      key,
      this.#vault.protected ? SEALED + this.#vault.sealText(key, value) : value,
    );
  }
  removeItem(key: string) {
    this.#store.removeItem(key);
  }
  /** Runs once the app is unlocked, for whatever was read while it wasn't. */
  onOpen(reload: () => void) {
    this.#reloads.push(reload);
  }
  /** Call after unlocking, and after a PIN is set or removed. Saves each item in the form it needs. */
  settle() {
    if (!this.#vault.unlocked) return;
    const keys = Array.from({ length: this.#store.length }, (_, index) => this.#store.key(index));
    for (const key of keys) {
      if (!key || !PLACE_KEYS.some(prefix => key.startsWith(prefix))) continue;
      const sealed = this.#store.getItem(key)?.startsWith(SEALED);
      if (sealed === this.#vault.protected) continue;
      const value = this.getItem(key);
      if (value !== null) this.setItem(key, value);
    }
    if (!this.#blocked) return;
    this.#blocked = false;
    for (const reload of this.#reloads) reload();
  }
}
