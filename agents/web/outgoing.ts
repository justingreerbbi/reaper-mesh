// The one way a message leaves the portal, so every sender meets the same encryption rules.
import { clearText, current, encryption, encryptionError, publicNotice } from './app-state.ts';
import { SendRules } from './send-rules.ts';

export const NO_KEY_REASON =
  "This channel is encrypted and this browser doesn't have the key. Scan its QR code to read it and send.";
export const NO_DIRECT_KEY_REASON =
  "Someone here encrypts direct messages with an old Public key that this browser doesn't have. You can only send unencrypted.";
export const UNCONFIRMED_REASON =
  "This browser has no key for this channel, so it can't tell if the others encrypt it. Scan its QR code, or choose to send unencrypted.";
export const PUBLIC_NOTICE_REASON =
  'Public is no longer encrypted. Anyone nearby can read what you send here.';

const rules = new SendRules(encryption, clearText, publicNotice);
export const encrypts = rules.encrypts.bind(rules);
export const clearTextBlock = rules.clearTextBlock.bind(rules);
export const canSendAgain = rules.canSendAgain.bind(rules);

/** Why nothing may be sent here, whoever is asking. Undefined when it may. */
export function channelSendBlock(destination: string, channel: number): string | undefined {
  if (encryptionError) return encryptionError;
  if (encrypts(destination, channel) && !encryption!.unlocked)
    return 'Encryption required. Unlock the app before sending.';
  const block = clearTextBlock(destination, channel);
  if (block === 'public') return PUBLIC_NOTICE_REASON;
  if (block === 'encrypted') return channel === 0 ? NO_DIRECT_KEY_REASON : NO_KEY_REASON;
  return block && UNCONFIRMED_REASON;
}

/** Whether to show the lock: never where the person's own messages go out unencrypted. */
export const looksEncrypted = (destination: string, channel: number) =>
  encrypts(destination, channel) || clearTextBlock(destination, channel) === 'encrypted';

/** Sends encrypted when the channel requires it. Throws rather than fall back to clear text. */
export function sendOver(body: string, destination: string, channel: number) {
  const blocked = channelSendBlock(destination, channel);
  if (blocked) throw new Error(blocked);
  const { adapter } = current();
  return encrypts(destination, channel)
    ? adapter.sendMessagePayload(
        encryption!.encrypt(body, channel, adapter.connection.device!, destination),
        destination,
        channel,
      )
    : adapter.sendMessage(body, destination, channel);
}
