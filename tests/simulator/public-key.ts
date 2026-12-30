// A saved key store that still holds a key for Public (channel 0), which is never used.
import {
  ENCRYPTION_POLICY_KEY,
  ENCRYPTION_VAULT_KEY,
  EncryptionVault,
} from '../../agents/web/encryption.ts';

type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export function memoryStore(): Store {
  const values = new Map<string, string>();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

/** Puts a Public key in a store, and returns it as a code. */
export function savePublicKey(store: Store, { required = true } = {}) {
  const maker = memoryStore();
  new EncryptionVault(maker).generate(1);
  const vault = JSON.parse(
    store.getItem(ENCRYPTION_VAULT_KEY) ?? maker.getItem(ENCRYPTION_VAULT_KEY)!,
  );
  const made = JSON.parse(maker.getItem(ENCRYPTION_VAULT_KEY)!).record.keys[0];
  const record = {
    channel: 0,
    epoch: 1,
    keyId: made.keyId,
    keyHex: made.keyHex,
  };
  const others = store.getItem(ENCRYPTION_VAULT_KEY) ? vault.record.keys : [];
  vault.record.keys = [...others, record];
  store.setItem(ENCRYPTION_VAULT_KEY, JSON.stringify(vault));
  const policy = JSON.parse(store.getItem(ENCRYPTION_POLICY_KEY) ?? '{"version":1,"required":[]}');
  if (required) policy.required.push(0);
  store.setItem(ENCRYPTION_POLICY_KEY, JSON.stringify(policy));
  const bundle = {
    format: 'RMKEY1',
    channel: 0,
    epoch: 1,
    keyId: record.keyId,
    key: record.keyHex,
  };
  return `RMKEY1.${Buffer.from(JSON.stringify(bundle)).toString('base64url')}`;
}
