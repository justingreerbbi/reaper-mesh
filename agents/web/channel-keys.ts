// When a channel may be given a key of its own, instead of the one its members already share.
import type { ClearTextGuard } from './clear-text.ts';
import type { EncryptionVault } from './encryption.ts';

/**
 * Whether other people encrypt this channel and its key isn't here. A key made here would not match
 * theirs, so the way in is their code (D70). Public is on every device, so it can always be given one.
 */
export function needsCode(channel: number, vault: EncryptionVault, guard: ClearTextGuard) {
  return (
    channel !== 0 &&
    !vault.hasKey(channel) &&
    (vault.isRequired(channel) || guard.encryptedByOthers(channel))
  );
}

/** Creates a channel's key, unless its members already have one. */
export function createKey(channel: number, vault: EncryptionVault, guard: ClearTextGuard) {
  if (needsCode(channel, vault, guard))
    throw new Error('This channel is already encrypted. Scan its QR code to get its key.');
  vault.generate(channel);
  guard.clear(channel);
}
