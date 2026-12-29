import { isEncryptedPayload } from '../../packages/protocol/encrypted-message.ts';
import { canonicalNode, conversationKey, type Incoming, type Outgoing } from './conversations.ts';
export const MESSAGE_UI_KEY = 'reaper-mesh.message-ui.v1';
/** Records kept, and how many are left after making room, so pruning is rare. */
const MAX_RECORDS = 4096;
const PRUNED_RECORDS = 3072;
const MAX_HIDDEN = 1024;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
/** `at` is when this browser first saw the message (ms since epoch); older records have none. */
type Flags = { read: boolean; deleted: boolean; at?: number };
export function receivedKey(source: string, message: Incoming) {
  return JSON.stringify([
    source,
    message.device,
    'in',
    canonicalNode(message.origin),
    message.messageId,
  ]);
}
export function sentKey(source: string, device: string, id: string) {
  return JSON.stringify([source, device, 'out', id]);
}
/** Which source a sent message's record belongs to, or undefined for a received message's. */
function sentSource(key: string): string | undefined {
  try {
    const parts = JSON.parse(key);
    return parts?.[2] === 'out' ? parts[0] : undefined;
  } catch {
    return undefined;
  }
}
export function messageScope(source: string, device: string) {
  return JSON.stringify([source, device]);
}
function threadKey(scope: string, key: string) {
  return JSON.stringify([scope, key]);
}
export function inConversation(
  message: Incoming,
  device: string,
  destination: string,
  channel: number,
) {
  return (
    message.device === device &&
    message.channel === channel &&
    (destination === 'broadcast'
      ? !message.destination || message.destination === 'broadcast'
      : canonicalNode(message.origin) === canonicalNode(destination) &&
        !!message.destination &&
        message.destination !== 'broadcast')
  );
}
export function hexBytes(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/u.test(value)) throw new Error('Saved encrypted message is malformed.');
  return Uint8Array.from(value.match(/../g)!, byte => Number.parseInt(byte, 16));
}
/**
 * Whether a channel has carried an encrypted envelope. `payloadHex` alone doesn't show that: it is
 * also set for any bytes that aren't text, and those say nothing about the channel (D41).
 */
export function hasEncryptedTraffic(
  incoming: readonly Pick<Incoming, 'channel' | 'payloadHex'>[],
  channel: number,
) {
  return incoming.some(
    m =>
      m.channel === channel &&
      !!m.payloadHex &&
      isEncryptedPayload(hexBytes(m.payloadHex), channel),
  );
}
/** Everything a device holds on one channel, including direct messages sent over it. */
export function channelIdentities(
  source: string,
  device: string,
  channel: number,
  outgoing: readonly Outgoing[],
  incoming: readonly Incoming[],
) {
  const sent = outgoing.filter(m => m.device === device && m.channel === channel);
  const received = incoming.filter(m => m.device === device && m.channel === channel);
  return {
    keys: [
      ...received.map(m => receivedKey(source, m)),
      ...sent.map(m => sentKey(source, device, m.id)),
    ],
    outgoing: sent.map(m => m.id),
    uploading: sent.some(m => m.state === 'receiving'),
  };
}
/** Presentation metadata only. Never writes transport state or emits device commands. */
export class MessageState {
  #records = new Map<string, Flags>();
  #hidden = new Set<string>();
  #store: Store;
  #writable: () => boolean;
  #initial = true;
  #now: () => number;
  /** Messages still held, whose records must outlive any pruning. */
  #received = new Set<string>();
  /** By source. Until one's sent history is first seen, all its sent records count as held. */
  #sent = new Map<string, Set<string>>();
  #ranks: Map<string, number> | undefined;
  constructor(store: Store, writable: () => boolean = () => true, now = Date.now) {
    this.#store = store;
    this.#writable = writable;
    this.#now = now;
    const raw = store.getItem(MESSAGE_UI_KEY);
    if (!raw) return;
    if (raw.length > 2097152) throw Error('Message UI history exceeds its limit.');
    const value = JSON.parse(raw);
    if (
      value?.version !== 1 ||
      !Array.isArray(value.records) ||
      value.records.length > 2 * MAX_RECORDS ||
      !Array.isArray(value.hidden) ||
      value.hidden.length > MAX_HIDDEN
    )
      throw Error('Invalid message UI history.');
    for (const row of value.records) {
      if (
        !Array.isArray(row) ||
        (row.length !== 3 && row.length !== 4) ||
        typeof row[0] !== 'string' ||
        row[0].length > 512 ||
        typeof row[1] !== 'boolean' ||
        typeof row[2] !== 'boolean' ||
        (row.length === 4 && (!Number.isSafeInteger(row[3]) || row[3] < 0)) ||
        this.#records.has(row[0])
      )
        throw Error('Invalid message UI entry.');
      this.#records.set(row[0], {
        read: row[1],
        deleted: row[2],
        ...(row.length === 4 ? { at: row[3] } : {}),
      });
    }
    for (const key of value.hidden) {
      if (typeof key !== 'string' || key.length > 512 || this.#hidden.has(key))
        throw Error('Invalid hidden conversation.');
      this.#hidden.add(key);
    }
    this.#initial = false;
  }
  #commit(records: Map<string, Flags>, hidden = this.#hidden) {
    if (!this.#writable())
      throw Error('This tab does not own message history. Close the other portal tab and reload.');
    // Records outlive their messages, so the oldest without one make room for new ones. Deletions
    // go last: they stop a board's inbox, which holds 8 messages, from bringing one back.
    if (records.size > MAX_RECORDS)
      for (const deletions of [false, true])
        for (const [key, flags] of records) {
          if (records.size <= PRUNED_RECORDS) break;
          if (flags.deleted === deletions && !this.#held(key)) records.delete(key);
        }
    if (hidden.size > MAX_HIDDEN) hidden = new Set([...hidden].slice(-MAX_HIDDEN));
    const raw = JSON.stringify({
      version: 1,
      records: [...records].map(([key, flags]) =>
        flags.at === undefined
          ? [key, flags.read, flags.deleted]
          : [key, flags.read, flags.deleted, flags.at],
      ),
      hidden: [...hidden],
    });
    if (raw.length > 2097152) throw Error('Message UI history exceeds its limit.');
    this.#store.setItem(MESSAGE_UI_KEY, raw); // Publish only after storage succeeds.
    this.#records = records;
    this.#hidden = hidden;
    this.#ranks = undefined;
  }
  #held(key: string) {
    if (this.#received.has(key)) return true;
    const source = sentSource(key);
    return source !== undefined && (this.#sent.get(source)?.has(key) ?? true);
  }
  /**
   * Where a message comes in the order this browser first saw them, which a reload keeps and a
   * changed clock cannot upset. Undefined for one it has no record of.
   */
  rank(key: string) {
    if (!this.#ranks) {
      this.#ranks = new Map();
      for (const id of this.#records.keys()) this.#ranks.set(id, this.#ranks.size);
    }
    return this.#ranks.get(key);
  }
  /** Only the first install baselines existing history as read; later reloads retain unread state. */
  observe(
    sources: readonly { source: string; messages: readonly Incoming[] }[],
    active?: { source: string; device: string; destination: string; channel: number },
  ) {
    const next = new Map(this.#records),
      now = this.#now();
    let changed = false;
    this.#received = new Set();
    for (const { source, messages } of sources)
      for (const message of messages) {
        const key = receivedKey(source, message),
          prior = next.get(key);
        this.#received.add(key);
        const read =
          this.#initial ||
          !!(
            active &&
            active.source === source &&
            inConversation(message, active.device, active.destination, active.channel)
          );
        if (!prior) {
          // The first install's baseline has no known arrival time; never invent one.
          next.set(
            key,
            this.#initial ? { read, deleted: false } : { read, deleted: false, at: now },
          );
          changed = true;
        } else if (read && !prior.read && !prior.deleted) {
          next.set(key, { ...prior, read: true });
          changed = true;
        }
      }
    if (changed || this.#initial) this.#commit(next);
    this.#initial = false;
  }
  deleted(key: string) {
    return !!this.#records.get(key)?.deleted;
  }
  unread(source: string, messages: readonly Incoming[]) {
    const seen = new Set<string>();
    return messages.filter(m => {
      const key = receivedKey(source, m),
        f = this.#records.get(key);
      if (!f || f.read || f.deleted || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  remove(keys: readonly string[], conversation?: { scope: string; key: string }) {
    const next = new Map(this.#records),
      hidden = new Set(this.#hidden);
    for (const key of keys) next.set(key, { read: true, deleted: true });
    if (conversation) hidden.add(threadKey(conversation.scope, conversation.key));
    this.#commit(next, hidden);
  }
  hidden(scope: string, key: string) {
    return this.#hidden.has(threadKey(scope, key));
  }
  reopen(scope: string, key: string) {
    const id = threadKey(scope, key);
    if (!this.#hidden.has(id)) return;
    const hidden = new Set(this.#hidden);
    hidden.delete(id);
    this.#commit(new Map(this.#records), hidden);
  }
  /**
   * Stamps sent messages first seen while still uploading, which is when they were sent.
   * Sent history restored after the upload finished has no known time and stays unstamped.
   */
  observeSent(source: string, device: string, messages: readonly Outgoing[]) {
    const next = new Map(this.#records),
      now = this.#now();
    let changed = false;
    const held = new Set<string>();
    this.#sent.set(source, held);
    for (const m of messages) {
      const key = sentKey(source, m.device, m.id);
      held.add(key);
      if (m.device !== device || m.state !== 'receiving' || next.has(key)) continue;
      next.set(key, { read: true, deleted: false, at: now });
      changed = true;
    }
    if (changed) this.#commit(next);
  }
  time(key: string) {
    return this.#records.get(key)?.at;
  }
}
