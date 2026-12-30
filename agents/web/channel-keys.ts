// When a channel may be given a key of its own, instead of the one its members already share.
import type { EncryptionVault } from './encryption.ts';

/**
 * Whether this channel had a key here that is gone. Its members still use it, and one made here would
 * not match theirs, so the way in is their code (D70).
 */
export function needsCode(channel: number, vault: EncryptionVault) {
  return !vault.hasKey(channel) && vault.isRequired(channel);
}

/** Creates a channel's key, unless its members already have one. The vault refuses one for Public. */
export function createKey(channel: number, vault: EncryptionVault) {
  if (needsCode(channel, vault))
    throw new Error('This channel is already encrypted. Scan its QR code to get its key.');
  vault.generate(channel);
}
