// The one way a message leaves the portal, so every sender meets the same encryption rules.
import {
  clearText,
  current,
  currentPrivate,
  encryption,
  encryptionError,
  publicNotice,
} from './app-state.ts';
import { isDirect, SendRules } from './send-rules.ts';

export const NO_KEY_REASON =
  "This channel is encrypted and this browser doesn't have the key. Scan its QR code to read it and send.";
export const UNCONFIRMED_REASON =
  "This browser has no key for this channel, so it can't tell if the others encrypt it. Scan its QR code, or choose to send unencrypted.";
export const PUBLIC_NOTICE_REASON =
  'Public is no longer encrypted. Anyone nearby can read what you send here.';

const rules = new SendRules(encryption, clearText, publicNotice);
export const encrypts = rules.encrypts.bind(rules);
export const clearTextBlock = rules.clearTextBlock.bind(rules);
export const canSendAgain = rules.canSendAgain.bind(rules);
export { isDirect };

/** Why nothing may be sent here, whoever is asking. Undefined when it may. */
export function channelSendBlock(destination: string, channel: number): string | undefined {
  if (isDirect(destination))
    return currentPrivate().sendBlock(current().adapter.connection.device, destination);
  if (encryptionError) return encryptionError;
  if (encrypts(destination, channel) && !encryption!.unlocked)
    return 'Encryption required. Unlock the app before sending.';
  const block = clearTextBlock(destination, channel);
  if (block === 'public') return PUBLIC_NOTICE_REASON;
  if (block === 'encrypted') return NO_KEY_REASON;
  return block && UNCONFIRMED_REASON;
}

/** Whether to show the lock: never where the person's own messages go out unencrypted. */
export const looksEncrypted = (destination: string, channel: number) =>
  encrypts(destination, channel) || clearTextBlock(destination, channel) === 'encrypted';

/**
 * Sends a direct message privately, and a channel's encrypted when it requires it. Throws rather
 * than fall back to clear text. A private message may wait for the person's key before it goes.
 */
export function sendOver(body: string, destination: string, channel: number) {
  const blocked = channelSendBlock(destination, channel);
  if (blocked) throw new Error(blocked);
  const { adapter } = current();
  const device = adapter.connection.device!;
  if (isDirect(destination)) return currentPrivate().send(device, destination, channel, body);
  return encrypts(destination, channel)
    ? adapter.sendMessagePayload(
        encryption!.encrypt(body, channel, device, destination),
        destination,
        channel,
      )
    : adapter.sendMessage(body, destination, channel);
}
