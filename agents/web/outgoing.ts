// The one way a message leaves the portal, so every sender meets the same encryption rules. Also the
// one way a channel message is opened.
import { signPublicMessage } from '../../packages/agent-core/channel-messages.ts';
import type { ReceivedItem } from '../../packages/agent-core/private-messages.ts';
import {
  current,
  currentPrivate,
  encryption,
  encryptionError,
  mode,
  preferences,
} from './app-state.ts';
import { canonicalNode } from './conversations.ts';
import { hexBytes } from './message-state.ts';
import { isPublic } from './public-open.ts';
import { isDirect, SendRules } from './send-rules.ts';

export const NO_KEY_REASON =
  "This browser doesn't have this channel's key. Scan its QR code to read it and send.";
export const NO_SIGNING_KEY_REASON =
  'You chose to sign what you send on Public. Set up private messages first, which makes the key, or turn signing off in the channel’s settings.';

const rules = new SendRules(encryption);
export const encrypts = rules.encrypts.bind(rules);
export const needsKey = rules.needsKey.bind(rules);
export const canSendAgain = rules.canSendAgain.bind(rules);
export { isDirect };

/** Whether messages here go out signed but readable, which is only a choice on Public (D80). */
export const signsPublic = (destination: string, channel: number) =>
  preferences.signPublic && isPublic(destination, channel);

/** Why nothing may be sent here, whoever is asking. Undefined when it may. */
export function channelSendBlock(destination: string, channel: number): string | undefined {
  const { connection } = current().adapter;
  if (isDirect(destination)) return currentPrivate().sendBlock(connection.device, destination);
  if (signsPublic(destination, channel) && currentPrivate().identity(connection.device) !== 'ready')
    return NO_SIGNING_KEY_REASON;
  if (encryptionError) return encryptionError;
  if (encrypts(destination, channel) && !encryption!.unlocked)
    return 'Encryption required. Unlock the app before sending.';
  if (needsKey(destination, channel)) return NO_KEY_REASON;
  return connection.addressBlock(destination, channel);
}

/** Whether to show the lock. Everything but Public is encrypted or doesn't go out at all. */
export const looksEncrypted = (destination: string, channel: number) =>
  !isPublic(destination, channel);

/**
 * Sends a direct message privately, and one on a private channel encrypted and signed. Throws rather
 * than fall back to clear text. A private message may wait for the person's key before it goes.
 */
export function sendOver(body: string, destination: string, channel: number) {
  const blocked = channelSendBlock(destination, channel);
  if (blocked) throw new Error(blocked);
  const { adapter } = current();
  const engine = currentPrivate();
  const device = adapter.connection.device!;
  if (isDirect(destination)) return engine.send(device, destination, channel, body);
  if (encrypts(destination, channel))
    return adapter.sendMessagePayload(
      encryption!.encrypt(body, channel, device, engine.signer(device)),
      destination,
      channel,
    );
  if (!signsPublic(destination, channel)) return adapter.sendMessage(body, destination, channel);
  const content = { kind: 'text', text: body, writtenAt: Date.now() } as const;
  return adapter.sendMessagePayload(
    signPublicMessage(device, content, engine.signer(device)!),
    destination,
    channel,
  );
}

/** Opens a received channel message. The same one always gives the same answer. */
export const openReceived = (item: ReceivedItem) =>
  encryption?.decrypt(
    hexBytes(item.payloadHex!),
    item.channel,
    item.origin,
    item.destination ?? 'broadcast',
    `${mode.value}:${item.device}:${canonicalNode(item.origin)}:${item.messageId}`,
  );
