// The one way a message leaves the portal, so every sender meets the same encryption rules.
import { clearText, current, encryption, encryptionError } from './app-state.ts';

export const NO_KEY_REASON =
  "This channel is encrypted and this browser doesn't have the key. Scan its QR code to read it and send.";
export const UNCONFIRMED_REASON =
  "This browser has no key for this channel, so it can't tell if the others encrypt it. Scan its QR code, or choose to send unencrypted.";

/** Why nothing may be sent on this channel, whoever is asking. Undefined when it may. */
export function channelSendBlock(channel: number): string | undefined {
  if (encryptionError) return encryptionError;
  if (encryption?.isRequired(channel) && !encryption.unlocked)
    return 'Encryption required. Unlock the app before sending.';
  const block = clearTextBlock(channel);
  return block && (block === 'encrypted' ? NO_KEY_REASON : UNCONFIRMED_REASON);
}

/**
 * Why nothing goes out unencrypted here until the person says so: others are known to encrypt the
 * channel, or nobody has said whether they do.
 */
export function clearTextBlock(channel: number): 'encrypted' | 'unconfirmed' | undefined {
  const hasKey = !!encryption?.hasKey(channel);
  if (hasKey) return undefined;
  if (encryption?.isRequired(channel) || clearText.blocked(channel, false)) return 'encrypted';
  return clearText.unconfirmed(channel, false) ? 'unconfirmed' : undefined;
}

/** Whether to show the lock: never where the person's own messages go out unencrypted. */
export const looksEncrypted = (channel: number) =>
  !!encryption?.isRequired(channel) || clearTextBlock(channel) === 'encrypted';

/** Sends encrypted when the channel requires it. Throws rather than fall back to clear text. */
export function sendOver(body: string, destination: string, channel: number) {
  const blocked = channelSendBlock(channel);
  if (blocked) throw new Error(blocked);
  const { adapter } = current();
  return encryption?.isRequired(channel)
    ? adapter.sendMessagePayload(
        encryption.encrypt(body, channel, adapter.connection.device!, destination),
        destination,
        channel,
      )
    : adapter.sendMessage(body, destination, channel);
}
