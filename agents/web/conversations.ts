import type { SignatureState } from '../../packages/agent-core/private-messages.ts';
import { heldText, RESULT_TEXT } from './private-words.ts';

/** UI projections only. No transport state, message replay, or fabricated timestamps. */
export type Outgoing = Readonly<{
  id: string;
  device: string;
  destination: string;
  channel: number;
  text: string;
  mapWire?: string;
  payloadHex?: string;
  encryptionState?: string;
  state: string;
  reason?: string;
  messageId?: string;
  /** Sealed with a private key. */
  isPrivate?: boolean;
  /** What the recipient's app said about a private message. */
  result?: 'delivered' | 'unreadable';
  /** Set when it arrived along a learned route: 1, plus the radios it went through. */
  route?: number;
  /** Whether it asked which radios it went through, and what came back (D86). */
  trace?: true;
  pathKey?: string;
  path?: string;
  /** One still waiting in this app (`state` is 'waiting'), and when it was written. */
  waiting?: 'key' | 'held' | 'turn';
  at?: number;
}>;
export type Incoming = Readonly<{
  device: string;
  origin: string;
  destination?: string;
  channel: number;
  text: string;
  mapWire?: string;
  payloadHex?: string;
  encryptionState?: string;
  messageId: string;
  /** The device was already holding it when this app connected, so it arrived earlier. */
  late?: boolean;
  /** The words of an unencrypted message that is hidden because it should have been encrypted. */
  rejectedText?: string;
  /** Sealed with a private key. */
  isPrivate?: boolean;
  /** Who its signature is from. Absent where nothing is signed, or where the seal shows it already. */
  signature?: SignatureState;
  /** When its sender says it was written, in milliseconds. */
  writtenAt?: number;
}>;
export type Conversation = Readonly<{
  key: string;
  destination: string;
  channel: number;
  name: string;
  preview: string;
  kind: 'channel' | 'direct';
}>;
/** Public is on every device for good. Anything else can go. */
export function canDeleteConversation(row: Pick<Conversation, 'kind' | 'channel'>) {
  return row.kind !== 'channel' || row.channel !== 0;
}
/**
 * Firmware before the node- naming change called a 48-bit node ID `heltec-` plus 12 hex digits,
 * whatever the board. It is the same node as `node-0000` plus those digits, the form every board
 * now uses, so messages saved from older firmware still match.
 */
export function canonicalNode(id: string) {
  return /^heltec-[0-9a-f]{12}$/.test(id) ? 'node-0000' + id.slice(7) : id;
}
/** The short ID the portal shows: the last four hex digits of a node ID, upper case. */
export function shortNode(node: string) {
  const match = /^node-[0-9a-f]{12}([0-9a-f]{4})$/.exec(canonicalNode(node));
  return match ? match[1].toUpperCase() : node;
}
/**
 * A name as another node sent it, without the characters that hide or reorder text: controls,
 * zero-width marks and direction overrides. They would let one node look exactly like another.
 */
export function plainName(name: string | undefined) {
  return (name ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}
/** A node's saved name, or `Node` and its short ID before it has been discovered. */
export const nodeLabel = (name: string | undefined, node: string) =>
  plainName(name) || `Radio ${shortNode(node)}`;
/** `nodeLabel`, with the short ID added when another known node shows the same name. */
export function distinctLabel(
  name: string | undefined,
  node: string,
  peers: readonly { node: string; name: string }[],
) {
  const label = nodeLabel(name, node);
  const same = (other: string) =>
    other.normalize('NFKC').toLowerCase() === label.normalize('NFKC').toLowerCase();
  const shared =
    same('This radio') ||
    peers.some(
      peer =>
        canonicalNode(peer.node) !== canonicalNode(node) && same(nodeLabel(peer.name, peer.node)),
    );
  return shared ? `${label} · ${shortNode(node)}` : label;
}
export function conversationKey(destination: string, channel: number) {
  return `${channel}:${canonicalNode(destination)}`;
}
/** Where a message comes in the order it was first seen here, if that is known. */
export type Order = (
  message: { received: Incoming; entry?: undefined } | { received?: undefined; entry: Outgoing },
) => number | undefined;
/** Oldest first. A message with no known place stays with the one before it in its own history. */
function inOrder<T extends Parameters<Order>[0]>(lists: readonly T[][], order: Order | undefined) {
  if (!order) return lists.flat();
  return lists
    .flatMap(list => {
      let last = -1;
      return list.map(message => ({ message, rank: (last = order(message) ?? last) }));
    })
    .sort((a, b) => a.rank - b.rank)
    .map(row => row.message);
}
export function threadMessages(
  device: string | undefined,
  destination: string,
  channel: number,
  outgoing: readonly Outgoing[],
  incoming: readonly Incoming[],
  order?: Order,
) {
  if (!device) return [];
  const received = incoming
    .filter(
      m =>
        m.device === device &&
        m.channel === channel &&
        (destination === 'broadcast'
          ? !m.destination || m.destination === 'broadcast'
          : canonicalNode(m.origin) === canonicalNode(destination) &&
            !!m.destination &&
            m.destination !== 'broadcast'),
    )
    .map(m => ({
      key: `in:${m.origin}:${m.messageId}`,
      direction: 'incoming' as const,
      text: m.text,
      mapWire: m.mapWire,
      origin: m.origin,
      status:
        m.encryptionState === 'decrypted'
          ? 'Encrypted · received by radio'
          : (m.encryptionState ?? 'Received on this channel'),
      entry: undefined,
      received: m,
    }));
  const sent = outgoing
    .filter(
      m =>
        m.device === device &&
        m.channel === channel &&
        canonicalNode(m.destination) === canonicalNode(destination),
    )
    .map(m => ({
      key: `out:${m.id}`,
      direction: 'outgoing' as const,
      text: m.text,
      mapWire: m.mapWire,
      origin: 'You',
      status: `${m.encryptionState ? `${m.encryptionState} · ` : ''}${deliveryLabel(m)}`,
      entry: m,
      received: undefined,
    }));
  return inOrder<(typeof received)[number] | (typeof sent)[number]>([received, sent], order);
}
export function deliveryLabel(m: Outgoing) {
  if (m.result === 'delivered') return RESULT_TEXT.delivered;
  if (m.reason === 'local-delivery') return 'Delivered locally · no radio transmission';
  if (m.state === 'transmitted' && m.destination === 'broadcast')
    return 'Broadcast transmitted · no recipient ACK';
  return (
    (
      {
        receiving: 'Uploading',
        queued: 'Queued on radio',
        transmitted: 'Transmitted · delivery unconfirmed',
        acknowledged: RESULT_TEXT.radio,
        waiting: 'Waiting in this app',
        failed: 'Failed',
        rejected: 'Rejected',
        unknown: 'Unknown · not resent',
      } as Record<string, string>
    )[m.state] ?? 'Unknown'
  );
}
/** How a message got there, when it followed a learned route (D85). Same wording as the mobile app. */
export function routeText(route?: number, pathKey?: string) {
  if (!route) return '';
  // Its radios are shown by name below, so they aren't counted here too.
  if (pathKey) return ' · learned route';
  if (route === 1) return ' · learned route, straight there';
  return ` · learned route, through ${route - 1} ${route === 2 ? 'radio' : 'radios'}`;
}
/**
 * Icon, color and wording for a sent message. Transmitted is not delivery, and acknowledged means
 * the destination device accepted it. Delivered means that the person's app opened it, not that
 * they read it. Same wording as the mobile app. `name` is who it was sent to.
 */
export function deliveryOf(
  m: Outgoing,
  name = 'The other person',
): {
  icon: 'pending' | 'sent' | 'unconfirmed' | 'done' | 'failed' | 'unknown';
  tone: 'good' | 'muted' | 'bad' | 'warn';
  label: string;
  /** Whether sending it again could help. */
  again?: boolean;
} {
  if (m.reason === 'local-delivery')
    return { icon: 'done', tone: 'good', label: 'Delivered locally, no radio transmission' };
  if (m.result === 'delivered')
    return {
      icon: 'done',
      tone: 'good',
      label: RESULT_TEXT.delivered + routeText(m.route, m.pathKey),
    };
  if (m.result === 'unreadable')
    return { icon: 'failed', tone: 'warn', label: RESULT_TEXT.unreadable(name), again: true };
  if (m.state === 'waiting')
    return {
      icon: 'pending',
      tone: m.waiting === 'held' ? 'warn' : 'muted',
      label:
        m.waiting === 'held'
          ? heldText(name)
          : m.waiting === 'key'
            ? `Waiting for ${name}'s key`
            : 'Waiting to send',
    };
  if (m.state === 'transmitted' && m.destination === 'broadcast')
    return {
      icon: 'sent',
      tone: 'good',
      label: 'Broadcast sent. Broadcasts have no acknowledgment',
    };
  switch (m.state) {
    case 'receiving':
      return { icon: 'pending', tone: 'muted', label: 'Sending to radio' };
    case 'queued':
      return { icon: 'pending', tone: 'muted', label: 'Queued on radio' };
    case 'transmitted':
      return {
        icon: 'unconfirmed',
        tone: 'muted',
        label: 'Sent, but not confirmed. They may be out of range',
        again: true,
      };
    case 'acknowledged':
      return {
        icon: 'sent',
        tone: 'good',
        label: RESULT_TEXT.radio + routeText(m.route, m.pathKey),
      };
    case 'failed':
      return {
        icon: 'failed',
        tone: 'bad',
        label: `Failed${m.reason ? `: ${m.reason}` : ''}`,
        again: true,
      };
    case 'rejected':
      return {
        icon: 'failed',
        tone: 'bad',
        label: `Rejected${m.reason ? `: ${m.reason}` : ''}`,
        again: true,
      };
    default:
      return {
        icon: 'unknown',
        tone: 'warn',
        label: 'Outcome unknown. It was not sent again',
        again: true,
      };
  }
}
/** Who can read a conversation, in the same words as the mobile app. */
export function privacyText(input: {
  self: boolean;
  hasKey: boolean;
  /** Public itself, which is always open. */
  open?: boolean;
  /** The radio's team, which can read everything its radios send. */
  team?: string;
}) {
  const { self, hasKey, open, team } = input;
  if (self) return 'This radio';
  if (open) return `Open: ${team ? `everyone on ${team}` : 'anyone nearby'} can read this`;
  return hasKey ? 'Encrypted' : 'No key in this browser';
}

/**
 * Who on a channel uses a key this browser doesn't have, going by the last message from each. Two
 * people who each make a key for one channel both look encrypted and can't read each other.
 */
export function otherKeySenders(incoming: readonly Incoming[], channel: number) {
  const last = new Map<string, boolean>();
  for (const m of incoming)
    if (
      m.channel === channel &&
      (m.destination ?? 'broadcast') === 'broadcast' &&
      (m.encryptionState === 'key-needed' || m.encryptionState === 'decrypted')
    )
      last.set(canonicalNode(m.origin), m.encryptionState === 'key-needed');
  return [...last].filter(([, other]) => other).map(([node]) => node);
}

/** A channel the device uses: its on-air ID (D45) and local name. */
export type ChannelName = Readonly<{ id: number; name: string }>;
export function channelLabel(channels: readonly ChannelName[], id: number) {
  return channels.find(channel => channel.id === id)?.name ?? `Channel ${id.toString(16)}`;
}
export function conversations(
  device: string | undefined,
  channels: readonly ChannelName[],
  peers: readonly { node: string; name: string }[],
  outgoing: readonly Outgoing[],
  incoming: readonly Incoming[],
  order?: Order,
  /** Radios nobody reads messages on. One is listed only for messages it already has. */
  silent: (node: string) => boolean = () => false,
): Conversation[] {
  const rows = new Map<string, Conversation>();
  const add = (destination: string, channel: number) => {
    const key = conversationKey(destination, channel);
    if (rows.has(key)) return;
    const kind = destination === 'broadcast' ? 'channel' : 'direct';
    const name =
      kind === 'channel'
        ? channelLabel(channels, channel)
        : canonicalNode(destination) === canonicalNode(device ?? '')
          ? 'This radio'
          : distinctLabel(
              peers.find(p => canonicalNode(p.node) === canonicalNode(destination))?.name,
              destination,
              peers,
            );
    const last = threadMessages(device, destination, channel, outgoing, incoming, order).at(-1);
    rows.set(key, {
      key,
      destination,
      channel,
      name,
      kind,
      preview: last ? last.text : kind === 'channel' ? 'No messages yet' : 'Direct message',
    });
  };
  for (const channel of channels) add('broadcast', channel.id);
  for (const m of outgoing) if (m.device === device) add(m.destination, m.channel);
  for (const m of incoming)
    if (m.device === device && m.destination && m.destination !== 'broadcast')
      add(m.origin, m.channel);
  for (const p of peers) if (!silent(p.node)) add(p.node, 0);
  return [...rows.values()];
}
/** Volatile drafts are isolated by transport/device/conversation and bounded. */
export class ConversationDrafts {
  #drafts = new Map<string, string>();
  save(key: string, value: string) {
    this.#drafts.delete(key);
    if (value) this.#drafts.set(key, value);
    while (this.#drafts.size > 64) this.#drafts.delete(this.#drafts.keys().next().value!);
  }
  get(key: string) {
    return this.#drafts.get(key) ?? '';
  }
}
