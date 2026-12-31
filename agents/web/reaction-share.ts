// Reactions in the portal (D84): their link to the radio, and the keys that protect them. The rules are
// in agent-core.
import {
  publicReaction,
  readPublicMessage,
  type Signed,
} from '../../packages/agent-core/channel-messages.ts';
import type { ReceivedItem } from '../../packages/agent-core/private-messages.ts';
import {
  canReactTo,
  type ReactionReading,
  type ReactionTarget,
} from '../../packages/agent-core/reactions.ts';
import { isPrivateMessage } from '../../packages/protocol/private-message.ts';
import {
  current,
  currentPrivate,
  currentReactions,
  messageState,
  mode,
  recovery,
  showError,
} from './app-state.ts';
import type { Incoming, Outgoing } from './conversations.ts';
import { hexBytes, receivedKey, sentKey } from './message-state.ts';
import { isDirect, openReceived, signsPublic } from './outgoing.ts';
import { linkOf, sealForChannel } from './private-ui.ts';
import { isPublic } from './public-open.ts';

/** A message in the thread, as a reaction finds it. Its key is the thread's own. */
export const receivedTarget = (m: Incoming): ReactionTarget => ({
  key: `in:${m.origin}:${m.messageId}`,
  sender: m.origin,
  destination: m.destination,
  channel: m.channel,
  messageId: m.messageId,
  payloadHex: m.payloadHex,
});
const sentTarget = (m: Outgoing): ReactionTarget => ({
  key: `out:${m.id}`,
  sender: m.device,
  destination: m.destination,
  channel: m.channel,
  messageId: m.messageId,
  payloadHex: m.payloadHex,
});
/** Only one the person can read, so nobody reacts to something hidden. */
export const canReact = (m: Incoming) =>
  (!m.encryptionState || m.encryptionState === 'decrypted') &&
  canReactTo(m.device, receivedTarget(m));

/** Everyone on a channel has its key, so there only the signature shows who reacted. */
function signedFor(item: ReceivedItem, signed: Signed | undefined) {
  const by = currentPrivate().signature(item.device, item.origin, signed);
  return by === 'verified' || by === 'known' || by === 'unknown';
}
function read(item: ReceivedItem): ReactionReading {
  if (isDirect(item.destination)) {
    if (!isPrivateMessage(item.payloadHex)) return 'other';
    const { state, reaction } = currentPrivate().open(item);
    if (state === 'control' && reaction) return { reaction, genuine: true };
    return state === 'decrypted' ? 'other' : undefined;
  }
  if (isPublic(item.destination ?? 'broadcast', item.channel)) {
    const found = readPublicMessage(hexBytes(item.payloadHex!), item.origin);
    if (found?.content.kind !== 'reaction') return 'other';
    // An unsigned one is as open as any message there, so anyone could have sent it.
    return {
      reaction: found.content,
      genuine: !found.signed || signedFor(item, found.signed),
    };
  }
  const opened = openReceived(item);
  if (opened?.state === 'decrypted') return 'other';
  if (opened?.state !== 'control') return undefined;
  const { content, signed } = opened;
  return content.kind === 'reaction'
    ? { reaction: content, genuine: signedFor(item, signed) }
    : 'other';
}

/** Runs before the messages are drawn, so a reaction is gone by the time they are read. */
export function tickReactions() {
  const { adapter } = current();
  const { connection } = adapter;
  const { device } = connection;
  if (!device || !recovery.writable) return;
  const engine = currentPrivate();
  // The person's own messages go first, unless they wait for a key.
  const writing = engine
    .waiting(device)
    .some(row => !row.held && engine.contact(device, row.to).state !== 'waiting');
  const link = linkOf(adapter);
  try {
    currentReactions().tick({
      ...link,
      canSend: link.canSend && !writing,
      messages: [
        ...connection.inbox.history
          .filter(m => m.device === device && !messageState?.deleted(receivedKey(mode.value, m)))
          .map(receivedTarget),
        ...connection.messaging.history
          .filter(
            m => m.device === device && !messageState?.deleted(sentKey(mode.value, m.device, m.id)),
          )
          .map(sentTarget),
      ],
      read,
      seal: (content, destination, channel) => {
        const signer = engine.signer(device);
        if (isDirect(destination)) return engine.sealNow(device, destination, channel, content);
        if (!isPublic(destination, channel))
          // Unsigned, nobody would take it in.
          return signer && sealForChannel(channel, content);
        if (!signsPublic(destination, channel)) return publicReaction(device, content);
        return signer && publicReaction(device, content, signer);
      },
    });
  } catch (error) {
    showError(error);
  }
}
