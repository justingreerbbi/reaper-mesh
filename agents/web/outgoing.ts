// The one way a message leaves the portal, so every sender meets the same encryption rules.
import { clearText, current, encryption, encryptionError } from './app-state.ts';

export const NO_KEY_REASON =
  "This channel is encrypted and this browser doesn't have the key. Sending is off so nothing goes out in the clear. Scan its QR code in Device, Channels.";

/** Why nothing may be sent on this channel, whoever is asking. Undefined when it may. */
export function channelSendBlock(channel: number): string | undefined {
  if (encryptionError) return encryptionError;
  if (encryption?.isRequired(channel) && !encryption.unlocked)
    return 'Encryption required. Unlock the app before sending.';
  if (clearText.blocked(channel, !!encryption?.hasKey(channel))) return NO_KEY_REASON;
  return undefined;
}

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
