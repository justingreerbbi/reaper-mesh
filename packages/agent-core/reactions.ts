/**
 * Reactions to messages (D84): who reacted to what, and when this radio's own go out. It has no network,
 * storage or cryptography of its own. Each app supplies those, so the web portal and the mobile app behave
 * the same.
 *
 * Everyone has at most one reaction on a message, and their newest one counts. A reaction is never a message:
 * it is not listed, counted or announced, and it gets no receipt.
 */
import { MESSAGE_REFERENCE_BYTES } from '../protocol/content.ts';
import { isChannelPayload } from '../protocol/encrypted-message.ts';
import {
  bytesToHex,
  hexToBytes,
  isPrivateMessage,
  joinBytes,
  privateNode,
} from '../protocol/private-message.ts';
import { NO_REACTION, reactionOf } from '../protocol/reaction.ts';
import type { Reaction, ReceivedItem } from './private-messages.ts';
import type { PrivateStore } from './private-store.ts';

/** A message this app holds, as a reaction finds it. */
export type ReactionTarget = Readonly<{
  /** The app's own name for it. */
  key: string;
  sender: string;
  destination?: string;
  channel: number;
  messageId?: string;
  payloadHex?: string;
}>;
/** What a received message is to this module: a reaction, something else, or not readable for now. */
export type ReactionReading =
  | Readonly<{
      reaction: Reaction;
      /** Whether it can be from who it says, going by its signature where there is one (D79). */
      genuine: boolean;
    }>
  | 'other'
  | undefined;
export interface ReactionLink {
  /** The connected radio, or undefined. */
  device: string | undefined;
  /** Whether it can take a message right now. */
  readonly canSend: boolean;
  /** Every message shown for this radio, oldest first. The same array means that nothing changed. */
  messages: readonly ReactionTarget[];
  received: readonly ReceivedItem[];
  read(item: ReceivedItem): ReactionReading;
  /** The payload for that conversation, or undefined while it can't be made. */
  seal(content: Reaction, destination: string, channel: number): Uint8Array | undefined;
  send(payload: Uint8Array, destination: string, channel: number): string;
  sent: readonly Readonly<{ id: string; device: string; state: string; destination: string }>[];
  forgetReceived(item: ReceivedItem): void;
  forgetSent(id: string): void;
}
export type OwnState = 'waiting' | 'sending' | 'sent' | 'failed';
/** What a screen shows on one message. */
export type ShownReactions = Readonly<{
  /** In the order of the list, with who chose each, this radio's own included. */
  all: readonly Readonly<{ code: number; nodes: readonly string[] }>[];
  /** This radio's own. One that was taken back stays, as code 0, until that has gone out. */
  own?: Readonly<{ code: number; state: OwnState }>;
}>;

/** The last own reaction that was given to the radio. */
type Upload = { code: number; id: string; state: 'sending' | 'sent' | 'failed' };
type Own = {
  code: number;
  /** When it was chosen, while it still has to go out. */
  chosenAt?: number;
  upload?: Upload;
  /** The time in the last one sent, in seconds, so none is older than the one before. */
  stamp: number;
};
type Row = {
  changedAt: number;
  /** By node, and when its sender says it was made. A 0 stays, so an older one can't come back. */
  others: Record<string, [code: number, at: number]>;
  own?: Own;
};
type Saved = {
  v: 1;
  /** By radio and the app's name for the message. */
  rows: Record<string, Row>;
  /** This app's uploads that the radio link still lists, so none is shown as a message. */
  uploads: string[];
};

/** Changing your mind within this time costs nothing on the air. */
export const REACTION_DELAY_MS = 2000;
/** One that couldn't go out by then isn't sent later by surprise. */
export const REACTION_EXPIRES_MS = 60_000;
export const MAX_REACTED_MESSAGES = 256;
/** On Public anyone can make up any number of people. */
export const MAX_REACTING_NODES = 24;
/** How far back a reaction looks for its message in a conversation. */
export const MAX_SEARCHED = 300;
const MAX_UPLOADS = 64;
const MAX_REMEMBERED = 2048;
const RETRY_MS = 5000;

const encoder = new TextEncoder();
const LABEL = encoder.encode('Reaper Mesh reaction');
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const isObject = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value);
const empty = (): Saved => ({ v: 1, rows: {}, uploads: [] });
const isDirect = (destination: string | undefined) => (destination ?? 'broadcast') !== 'broadcast';
const itemKey = (item: Pick<ReceivedItem, 'device' | 'origin' | 'messageId'>) =>
  `${item.device}|${item.origin}|${item.messageId}`;

function valid(value: unknown): value is Saved {
  const saved = value as Saved;
  return (
    saved?.v === 1 &&
    isObject(saved.rows) &&
    Array.isArray(saved.uploads) &&
    Object.values(saved.rows).every(
      row =>
        Number.isFinite(row?.changedAt) &&
        isObject(row.others) &&
        Object.values(row.others).every(
          other => Array.isArray(other) && other.every(Number.isFinite),
        ) &&
        (row.own === undefined ||
          (Number.isInteger(row.own?.code) && Number.isFinite(row.own.stamp))),
    )
  );
}

/**
 * What both ends of a message already share that no other message has: all of an encrypted one, or on Public
 * its ID on the radio. Undefined for a message nobody can react to, such as one that wasn't encrypted.
 */
function identityOf(m: ReactionTarget): Uint8Array | undefined {
  if (!isDirect(m.destination) && m.channel === 0)
    return m.messageId ? encoder.encode(m.messageId) : undefined;
  if (!m.payloadHex) return undefined;
  const bytes = hexToBytes(m.payloadHex);
  const sealed = isDirect(m.destination)
    ? isPrivateMessage(m.payloadHex)
    : isChannelPayload(bytes, m.channel);
  return sealed ? bytes : undefined;
}
/** How a reaction names its message. The sender is part of it, so a copy by someone else isn't the same. */
export function messageReference(
  hash: (data: Uint8Array) => Uint8Array,
  message: ReactionTarget,
): string | undefined {
  const sender = privateNode(message.sender),
    identity = sender && identityOf(message);
  return identity
    ? bytesToHex(
        hash(joinBytes(LABEL, hexToBytes(sender.slice(5)), identity)).slice(
          0,
          MESSAGE_REFERENCE_BYTES,
        ),
      )
    : undefined;
}
/** Whether this radio can react to a message at all: one from another person on this network. */
export function canReactTo(device: string | undefined, message: ReactionTarget) {
  const sender = privateNode(message.sender);
  return !!sender && sender !== privateNode(device) && !!identityOf(message);
}

export class Reactions {
  #hash: (data: Uint8Array) => Uint8Array;
  #store: PrivateStore;
  #now: () => number;
  #loaded = false;
  #saved = empty();
  /** Received messages that aren't reactions, and ones that are but couldn't be removed. */
  #ordinary = new Set<string>();
  #hidden = new Set<string>();
  #references = new Map<string, string | undefined>();
  #retryAt = 0;
  /** The messages that were last looked through for ones that are gone. */
  #settled: { messages?: readonly ReactionTarget[]; revision: number } = { revision: -1 };
  /** Goes up when anything a screen could show changes. */
  revision = 0;

  constructor(
    hash: (data: Uint8Array) => Uint8Array,
    store: PrivateStore,
    now: () => number = Date.now,
  ) {
    this.#hash = hash;
    this.#store = store;
    this.#now = now;
  }

  // ---- Storage ----

  /** Follows the app's lock. Damaged data starts again empty: it holds nothing worth stopping for. */
  #load() {
    if (this.#loaded && !this.#store.unlocked) this.#clear();
    if (this.#loaded || !this.#store.unlocked) return this.#loaded;
    let saved: unknown;
    try {
      saved = this.#store.read('reactions');
    } catch {
      // Not readable, so there are none.
    }
    this.#saved = valid(saved) ? saved : empty();
    this.#loaded = true;
    this.revision++;
    return true;
  }
  #clear() {
    this.#loaded = false;
    this.#saved = empty();
    this.#ordinary.clear();
    this.revision++;
  }
  /** Reads everything again, after it was replaced or its protection changed. */
  reload() {
    this.#clear();
    this.#load();
  }
  /** Each change is saved before it counts, so a failed write leaves everything as it was. */
  #edit(edit: (next: Saved) => void) {
    const next = copy(this.#saved);
    edit(next);
    this.#store.write('reactions', next);
    this.#saved = next;
    this.revision++;
  }
  /** The row to change, made if there is none, with the ones changed longest ago making room. */
  #row(next: Saved, id: string): Row {
    const row = (next.rows[id] ??= { changedAt: 0, others: {} });
    row.changedAt = this.#now();
    const ids = Object.keys(next.rows);
    if (ids.length > MAX_REACTED_MESSAGES) {
      const oldest = ids
        .filter(other => other !== id)
        .reduce((a, b) => (next.rows[b].changedAt < next.rows[a].changedAt ? b : a));
      delete next.rows[oldest];
    }
    return row;
  }

  // ---- The screen ----

  /** The reactions on a message, by the app's own name for it. Undefined when there are none. */
  on(device: string | undefined, key: string): ShownReactions | undefined {
    const me = privateNode(device);
    if (!me || !this.#load()) return undefined;
    const row = this.#saved.rows[`${me}|${key}`];
    if (!row) return undefined;
    const nodes = new Map<number, string[]>();
    const add = (code: number, node: string) => {
      if (reactionOf(code)) nodes.set(code, [...(nodes.get(code) ?? []), node]);
    };
    if (row.own) add(row.own.code, me);
    for (const [node, [code]] of Object.entries(row.others)) add(code, node);
    const own = row.own && { code: row.own.code, state: stateOf(row.own) };
    const shown = own && (own.code !== NO_REACTION || own.state !== 'sent') ? own : undefined;
    if (!nodes.size && !shown) return undefined;
    return {
      all: [...nodes].sort(([a], [b]) => a - b).map(([code, who]) => ({ code, nodes: who })),
      ...(shown ? { own: shown } : {}),
    };
  }
  /**
   * The person chose a reaction. Choosing the one they have takes it back, or sends it again if it didn't get
   * through. Choosing 0 takes back one that others may still see. It goes out from `tick`, a moment later.
   */
  react(device: string, message: ReactionTarget, code: number) {
    const me = privateNode(device);
    if (!me || !this.#load()) throw new Error('Unlock the app to react to messages.');
    if (code !== NO_REACTION && !reactionOf(code)) throw new Error('Choose one of the reactions.');
    if (!canReactTo(device, message)) throw new Error("You can't react to this message.");
    const id = `${me}|${message.key}`;
    const held = this.#saved.rows[id]?.own;
    const again = held?.code === code && stateOf(held) === 'failed';
    const next = held?.code === code && !again ? NO_REACTION : code;
    const { upload } = held ?? {};
    if (!held && next === NO_REACTION) return;
    const since = this.#now();
    this.#edit(saved => {
      const row = this.#row(saved, id);
      if (!upload?.id && next === NO_REACTION) {
        // It never left this app, so there is nothing to take back.
        delete row.own;
        if (!Object.keys(row.others).length) delete saved.rows[id];
        return;
      }
      // Back to what the radio already has: nothing more to send.
      const settled = upload?.code === next && upload.state !== 'failed';
      row.own = {
        code: next,
        stamp: held?.stamp ?? 0,
        ...(settled ? {} : { chosenAt: since }),
        ...(upload ? { upload } : {}),
      };
    });
  }

  // ---- The message list ----

  /** Whether a received message is a reaction, so it isn't shown, counted or announced. */
  isReceived(item: Pick<ReceivedItem, 'device' | 'origin' | 'messageId'>) {
    return this.#hidden.has(itemKey(item));
  }
  isSent(id: string) {
    return this.#load() && this.#saved.uploads.includes(id);
  }

  // ---- The radio ----

  /**
   * One pass over a connected radio: takes in reactions, then sends at most one. Run it before messages are
   * read for the screen, and once every message that arrived is in `messages`.
   */
  tick(link: ReactionLink) {
    const me = privateNode(link.device);
    if (!me || !this.#load()) return;
    for (const item of link.received)
      if (item.device === link.device && item.payloadHex) this.#receive(me, item, link);
    this.#settle(me, link);
    this.#sendOne(me, link);
  }
  #receive(me: string, item: ReceivedItem, link: ReactionLink) {
    const key = itemKey(item);
    if (this.#ordinary.has(key)) return;
    const read = link.read(item);
    // It may open later, once its key is here.
    if (read === undefined) return;
    if (read === 'other') {
      this.#ordinary.add(key);
      if (this.#ordinary.size > MAX_REMEMBERED)
        this.#ordinary.delete(this.#ordinary.values().next().value!);
      return;
    }
    this.#hidden.add(key);
    if (this.#hidden.size > MAX_REMEMBERED)
      this.#hidden.delete(this.#hidden.values().next().value!);
    if (read.genuine) this.#take(me, item, read.reaction, link.messages);
    link.forgetReceived(item);
  }
  /** Keeps someone's reaction if this app has the message it is on, in the conversation it came in. */
  #take(
    me: string,
    item: ReceivedItem,
    { to, reaction, writtenAt }: Reaction,
    messages: readonly ReactionTarget[],
  ) {
    const them = privateNode(item.origin);
    if (!them || them === me || (reaction !== NO_REACTION && !reactionOf(reaction))) return;
    const direct = isDirect(item.destination);
    let searched = 0;
    for (let index = messages.length - 1; index >= 0 && searched < MAX_SEARCHED; index--) {
      const message = messages[index];
      if (message.channel !== item.channel || isDirect(message.destination) !== direct) continue;
      // People react to each other's messages, never to their own. A direct one is only between two.
      const sender = privateNode(message.sender);
      if (sender === them || (direct && privateNode(message.destination) !== them)) continue;
      searched++;
      if (this.#reference(message) !== to) continue;
      const id = `${me}|${message.key}`;
      const others = this.#saved.rows[id]?.others ?? {};
      const held = others[them];
      if (held ? writtenAt <= held[1] : Object.keys(others).length >= MAX_REACTING_NODES) return;
      this.#edit(next => {
        this.#row(next, id).others[them] = [reaction, writtenAt];
      });
      return;
    }
  }
  #reference(message: ReactionTarget) {
    const id = `${message.sender}|${message.key}|${message.messageId ?? ''}`;
    if (!this.#references.has(id)) {
      this.#references.set(id, messageReference(this.#hash, message));
      if (this.#references.size > MAX_REMEMBERED)
        this.#references.delete(this.#references.keys().next().value!);
    }
    return this.#references.get(id);
  }
  /** Follows what this app sent, and drops the reactions of messages that are gone. */
  #settle(me: string, link: ReactionLink) {
    const now = this.#now();
    const { rows, uploads } = this.#saved;
    const mine = Object.entries(rows).filter(([id]) => id.startsWith(`${me}|`));
    if (!mine.length && !uploads.length) return;
    const sent = new Map(
      link.sent.filter(row => row.device === link.device).map(row => [row.id, row]),
    );
    const gone = this.#gone(me, mine, link.messages);
    const ended = mine.flatMap(([id, { own }]) => {
      if (!own || gone.includes(id)) return [];
      const upload = own.upload?.state === 'sending' ? sent.get(own.upload.id) : undefined;
      const state =
        own.upload?.state !== 'sending' || (upload && inHand(upload))
          ? undefined
          : upload && (upload.state === 'acknowledged' || upload.state === 'transmitted')
            ? ('sent' as const)
            : ('failed' as const);
      const expired = own.chosenAt !== undefined && !recent(own.chosenAt, now);
      return state || expired ? [{ id, state, expired }] : [];
    });
    if (gone.length || ended.length)
      this.#edit(next => {
        for (const id of gone) delete next.rows[id];
        for (const { id, state, expired } of ended) {
          const own = next.rows[id].own!;
          if (state) own.upload!.state = state;
          if (!expired) continue;
          delete own.chosenAt;
          // Without an ID, none ever went out.
          own.upload = { code: own.code, id: own.upload?.id ?? '', state: 'failed' };
        }
      });
    const done = uploads.filter(id => sent.has(id) && !inHand(sent.get(id)!));
    for (const id of done) link.forgetSent(id);
    if (done.length)
      this.#edit(next => {
        next.uploads = next.uploads.filter(id => !done.includes(id));
      });
  }
  #gone(me: string, mine: [string, Row][], messages: readonly ReactionTarget[]) {
    const { revision } = this;
    if (this.#settled.messages === messages && this.#settled.revision === revision) return [];
    const keys = new Set(messages.map(message => `${me}|${message.key}`));
    this.#settled = { messages, revision };
    return mine.map(([id]) => id).filter(id => !keys.has(id));
  }
  #sendOne(me: string, link: ReactionLink) {
    const now = this.#now();
    if (!link.canSend || (this.#retryAt > now && this.#retryAt - now <= RETRY_MS)) return;
    if (!Object.values(this.#saved.rows).some(row => row.own?.chosenAt !== undefined)) return;
    // One at a time, so a few of them never fill the radio's queue ahead of someone's message.
    if (link.sent.some(row => row.device === link.device && this.isSent(row.id) && inHand(row)))
      return;
    for (const message of link.messages) {
      const id = `${me}|${message.key}`;
      const own = this.#saved.rows[id]?.own;
      if (own?.chosenAt === undefined || now - own.chosenAt < REACTION_DELAY_MS) continue;
      const to = this.#reference(message);
      if (!to) continue;
      const channel = message.channel;
      const destination = isDirect(message.destination) ? message.sender : 'broadcast';
      const stamp = Math.max(Math.floor(now / 1000), own.stamp + 1);
      try {
        const payload = link.seal(
          { kind: 'reaction', to, reaction: own.code, writtenAt: stamp * 1000 },
          destination,
          channel,
        );
        if (!payload) continue;
        if (
          isDirect(destination)
            ? !isPrivateMessage(bytesToHex(payload))
            : channel !== 0 && !isChannelPayload(payload, channel)
        )
          throw new Error('A reaction to a private message is never sent without encryption.');
        const upload = link.send(payload, destination, channel);
        this.#edit(next => {
          next.uploads = [...next.uploads, upload].slice(-MAX_UPLOADS);
          next.rows[id].own = {
            code: own.code,
            stamp,
            upload: { code: own.code, id: upload, state: 'sending' },
          };
        });
      } catch {
        // The radio refused it. It is tried again until it expires.
        this.#retryAt = now + RETRY_MS;
      }
      return;
    }
  }
}

/** A clock that was set back must not keep one waiting for good. */
const recent = (at: number, now: number) => now >= at && now - at < REACTION_EXPIRES_MS;
const stateOf = (own: Own): OwnState =>
  own.chosenAt !== undefined ? 'waiting' : (own.upload?.state ?? 'failed');
/** Still with the radio. Nobody answers a broadcast, so that one is done once it is sent. */
const inHand = (row: Readonly<{ state: string; destination: string }>) =>
  row.state === 'receiving' ||
  row.state === 'queued' ||
  (row.state === 'transmitted' && isDirect(row.destination));
