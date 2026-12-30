// Saved state from an earlier version, which let Public (channel 0) have a key.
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

/** Gives a store a Public key as an earlier version saved it, and returns it as a code. */
export function savePublicKey(store: Store, { required = true, key = '' } = {}) {
  const maker = memoryStore();
  new EncryptionVault(maker).generate(1);
  const vault = JSON.parse(
    store.getItem(ENCRYPTION_VAULT_KEY) ?? maker.getItem(ENCRYPTION_VAULT_KEY)!,
  );
  const made = JSON.parse(maker.getItem(ENCRYPTION_VAULT_KEY)!).record.keys[0];
  const shared = key && JSON.parse(Buffer.from(key.slice(7), 'base64url').toString());
  const record = {
    channel: 0,
    epoch: 1,
    keyId: shared ? shared.keyId : made.keyId,
    keyHex: shared ? shared.key : made.keyHex,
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
