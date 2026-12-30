// Private messages in the browser: libsodium behind the shared Noise code, and storage for its keys
// that follows the app PIN (D73).
import sodium from 'libsodium-wrappers-sumo';
import type { NoisePrimitives } from '../../packages/agent-core/noise.ts';
import type { PrivateStore, StoreSection } from '../../packages/agent-core/private-store.ts';

await sodium.ready;

export const sodiumPrimitives: NoisePrimitives = {
  random: length => sodium.randombytes_buf(length),
  publicKey: secret => sodium.crypto_scalarmult_base(secret),
  sharedKey: (secret, publicKey) => sodium.crypto_scalarmult(secret, publicKey),
  hash: data => sodium.crypto_generichash(64, data, null),
  seal: (key, nonce, data, plain) =>
    sodium.crypto_aead_chacha20poly1305_ietf_encrypt(plain, data, null, nonce, key),
  open: (key, nonce, data, sealed) =>
    sodium.crypto_aead_chacha20poly1305_ietf_decrypt(null, sealed, data, nonce, key),
};

/** For the demo, whose keys are never saved. */
export class MemoryPrivateStore implements PrivateStore {
  #unlocked: () => boolean;
  #sections = new Map<StoreSection, unknown>();
  constructor(unlocked: () => boolean) {
    this.#unlocked = unlocked;
  }
  get unlocked() {
    return this.#unlocked();
  }
  read(section: StoreSection) {
    return this.#sections.get(section);
  }
  write(section: StoreSection, value: unknown) {
    this.#sections.set(section, value);
  }
}

/** The key that protects the rest, wrapped by the PIN when there is one. */
export const PRIVATE_WRAP_KEY = 'reaper-mesh.private-wrap.v1';
export const privateSectionKey = (section: StoreSection) => `reaper-mesh.private-${section}.v1`;
const SECTIONS: readonly StoreSection[] = ['keys', 'messages', 'traffic'];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const { URLSAFE_NO_PADDING } = sodium.base64_variants;
const toText = (bytes: Uint8Array) => sodium.to_base64(bytes, URLSAFE_NO_PADDING);
const toBytes = (text: unknown) => sodium.from_base64(String(text), URLSAFE_NO_PADDING);

function seal(value: Uint8Array, label: string, key: Uint8Array) {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const sealed = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    value,
    encoder.encode(label),
    null,
    nonce,
    key,
  );
  return { nonce: toText(nonce), sealed: toText(sealed) };
}
function unseal(value: Record<string, unknown>, label: string, key: Uint8Array) {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    toBytes(value.sealed),
    encoder.encode(label),
    toBytes(value.nonce),
    key,
  );
}

/**
 * Its own storage keys, not fields of the channel key vault: versions before D73 rewrite that vault
 * with only the fields they know, which would erase these. A random key seals every section, and only
 * that key is wrapped again when the PIN changes, in one write.
 */
export class PrivateVault implements PrivateStore {
  #storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  #writable: () => boolean;
  #key: Uint8Array | undefined;

  constructor(
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
    writable: () => boolean = () => true,
  ) {
    this.#storage = storage;
    this.#writable = writable;
    try {
      if (!this.protected) this.#openPlain();
    } catch {
      this.#key = undefined;
    }
  }
  /** What opens it, while the app itself is unlocked: the PIN from before, or only starting over. */
  get needs(): 'pin' | 'reset' | undefined {
    if (this.#key) return undefined;
    try {
      return this.#wrap()?.protection === 'pin' ? 'pin' : 'reset';
    } catch {
      return 'reset';
    }
  }
  #wrap() {
    const raw = this.#storage.getItem(PRIVATE_WRAP_KEY);
    if (raw === null) return undefined;
    let wrap: { version?: unknown; protection?: unknown; [field: string]: unknown };
    try {
      wrap = JSON.parse(raw);
    } catch {
      wrap = {};
    }
    if (wrap?.version !== 1 || (wrap.protection !== 'none' && wrap.protection !== 'pin'))
      throw new Error('Saved private message keys are damaged. They were kept.');
    return wrap;
  }
  /** Whether a PIN is needed. Data without its key counts, since it can't be opened either. */
  get protected() {
    try {
      const wrap = this.#wrap();
      return wrap ? wrap.protection === 'pin' : this.#hasData();
    } catch {
      return true;
    }
  }
  #hasData() {
    return SECTIONS.some(section => this.#storage.getItem(privateSectionKey(section)) !== null);
  }
  get unlocked() {
    return !!this.#key;
  }
  #openPlain() {
    const wrap = this.#wrap();
    if (wrap) {
      const key = toBytes(wrap.key);
      if (key.length !== 32) throw new Error('Saved private message keys are damaged.');
      this.#key = key;
    } else if (this.#writable()) {
      const key = sodium.randombytes_buf(32);
      this.#storage.setItem(
        PRIVATE_WRAP_KEY,
        JSON.stringify({ version: 1, protection: 'none', key: toText(key) }),
      );
      this.#key = key;
    }
  }
  #derive(pin: string, salt: Uint8Array) {
    return sodium.crypto_pwhash(
      32,
      pin,
      salt,
      sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
      sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    );
  }
  /**
   * Opens with the app's PIN. Keys stored open are wrapped with it now, which finishes a PIN change
   * that was cut short. Returns false for keys that an earlier PIN protects.
   */
  unlock(pin: string) {
    if (this.#key) {
      this.protect(pin);
      return true;
    }
    if (!this.protected) this.#openPlain();
    if (this.#key) {
      this.protect(pin);
      return true;
    }
    const wrap = this.#wrap();
    if (!wrap) return false;
    const key = this.#derive(pin, toBytes(wrap.salt));
    try {
      this.#key = unseal(wrap, 'Reaper Mesh private key', key);
      return true;
    } catch {
      return false;
    } finally {
      sodium.memzero(key);
    }
  }
  /** Wraps the key with a PIN, new or changed. */
  protect(pin: string) {
    this.#assert();
    const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
    const key = this.#derive(pin, salt);
    try {
      this.#storage.setItem(
        PRIVATE_WRAP_KEY,
        JSON.stringify({
          version: 1,
          protection: 'pin',
          salt: toText(salt),
          ...seal(this.#key!, 'Reaper Mesh private key', key),
        }),
      );
    } finally {
      sodium.memzero(key);
    }
  }
  unprotect() {
    this.#assert();
    this.#storage.setItem(
      PRIVATE_WRAP_KEY,
      JSON.stringify({ version: 1, protection: 'none', key: toText(this.#key!) }),
    );
  }
  /** Gives up keys that can't be opened, for someone who was asked. A new key is made after this. */
  startOver() {
    if (!this.#writable()) throw new Error('This tab is read-only.');
    for (const section of SECTIONS) this.#storage.removeItem(privateSectionKey(section));
    this.#storage.removeItem(PRIVATE_WRAP_KEY);
    this.#key = undefined;
    this.#openPlain();
  }
  lock() {
    if (this.protected) this.dispose();
  }
  dispose() {
    if (this.#key) sodium.memzero(this.#key);
    this.#key = undefined;
  }
  #assert() {
    if (!this.#key) throw new Error('Unlock the app to use private messages.');
    if (!this.#writable())
      throw new Error('This tab is read-only; open the device-owning tab to use private messages.');
  }
  read(section: StoreSection) {
    if (!this.#key) throw new Error('Unlock the app to use private messages.');
    const raw = this.#storage.getItem(privateSectionKey(section));
    if (raw === null) return undefined;
    return JSON.parse(
      decoder.decode(unseal(JSON.parse(raw), `Reaper Mesh private ${section}`, this.#key)),
    );
  }
  write(section: StoreSection, value: unknown) {
    this.#assert();
    const plain = encoder.encode(JSON.stringify(value));
    try {
      this.#storage.setItem(
        privateSectionKey(section),
        JSON.stringify({
          version: 1,
          ...seal(plain, `Reaper Mesh private ${section}`, this.#key!),
        }),
      );
    } finally {
      sodium.memzero(plain);
    }
  }
}
