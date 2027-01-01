/**
 * Private direct messages (D73): who holds which key, what is waiting for one, and what goes over the
 * radio about it. It has no network, storage or cryptography of its own. Each app supplies those, so
 * the web portal and the mobile app behave the same.
 *
 * Every radio has a key pair in each app it is used with. Losing or replacing the app's data loses
 * it, and other people then see that the key changed.
 */
import type { PrivateStore } from './private-store.ts';
import { newSecret, noiseOpen, noiseSeal } from './noise.ts';
import { decodeContent, encodeContent, type Content } from '../protocol/content.ts';
import { isLocationText } from '../protocol/private-location.ts';
import type { Signed, Signer } from './channel-messages.ts';
import { sign, verifySignature, type SigningPrimitives } from './signing.ts';
import {
  bytesToHex,
  hexToBytes,
  isPrivateControl,
  joinBytes,
  keyFrame,
  KEY_ID_BYTES,
  MAX_PRIVATE_TEXT_BYTES,
  MAX_RECEIPT_REFERENCES,
  parsePrivateFrame,
  privateNode,
  privatePrologue,
  REFERENCE_BYTES,
  sealedHeader,
  unreadableFrame,
  type PrivateFrame,
} from '../protocol/private-message.ts';

type Sealed = Extract<PrivateFrame, { kind: 'message' | 'receipt' }>;

type KeyPair = { secret: string; publicKey: string };
/** `settled` once the person has said whether this radio already has a key on another device. */
type Identity = KeyPair & { at: number; settled?: true; used?: true; old?: KeyPair[] };
type Contact = {
  publicKey: string;
  at: number;
  verified?: true;
  used?: true;
  /** They have this radio's key too: something sealed to it came from them. */
  mutual?: true;
  /** A different key that was heard for them, waiting for the person to decide. Nothing uses it. */
  changed?: string;
  refused?: string[];
  old?: string[];
};
type Keys = { v: 1; radios: Record<string, Identity>; contacts: Record<string, Contact> };
export type WaitingMessage = {
  id: string;
  me: string;
  to: string;
  /** The destination as the radio is given it. */
  destination: string;
  channel: number;
  text: string;
  at: number;
  /** The person changed their key after this was written, so it only goes when they say so. */
  held?: true;
  /** Set just before the upload, so a crash in between can't send it twice. */
  reference?: string;
};
type SentMessage = {
  me: string;
  to: string;
  text: string;
  reference: string;
  keyId: string;
  result?: 'delivered' | 'unreadable';
  /** Their key was asked for again after nobody confirmed this one. */
  probed?: true;
};
type Messages = { v: 1; waiting: WaitingMessage[]; sent: Record<string, SentMessage> };
type Reply = {
  me: string;
  to: string;
  destination: string;
  channel: number;
  kind: 'keyAnswer' | 'unreadable';
  data?: string;
  known?: true;
  at: number;
};
/** Who a signature is from, going by the key known here for the node the message names (D79). */
export type SignatureState =
  | 'verified'
  | 'known'
  /** By a key they used before the one known now. */
  | 'earlier'
  /** Nobody's key is known for that node yet, so it proves nothing. */
  | 'unknown'
  /** Not by the key known for that node. Someone else may have written it. */
  | 'different'
  | 'unsigned'
  | 'locked';
type Traffic = {
  v: 1;
  /** Messages already opened, by contact: ephemeral key and the radio message that carried it. */
  seen: Record<string, [string, string][]>;
  handled: string[];
  asked: Record<string, { count: number; at: number; destination: string; channel: number }>;
  askTimes: number[];
  replies: Reply[];
  replyTimes: [string, number, 0 | 1][];
  receipts: Record<
    string,
    { destination: string; channel: number; at: number; references: string[] }
  >;
  receiptTimes: Record<string, number[]>;
};

export type Reaction = Extract<Content, { kind: 'reaction' }>;
export type OpenedState =
  | 'decrypted'
  /** A reaction (D84), which is never shown as a message. */
  | 'control'
  | 'locked'
  | 'unsettled'
  | 'unsaved'
  | 'sender-unknown'
  | 'changed-key'
  | 'other-key'
  | 'invalid'
  | 'replay'
  | 'unsupported';
export type Opened = Readonly<{
  state: OpenedState;
  text: string;
  writtenAt?: number;
  reaction?: Reaction;
}>;
export type ReceivedItem = Readonly<{
  device: string;
  origin: string;
  destination?: string;
  channel: number;
  messageId: string;
  payloadHex?: string;
}>;
export type SentItem = Readonly<{ id: string; device: string; state: string; payloadHex?: string }>;
/** The radio link, as the engine needs it. */
export interface PrivateLink {
  /** The connected radio, or undefined. */
  device: string | undefined;
  /** Whether it can take a message right now. */
  readonly canSend: boolean;
  /**
   * `open` lets the radio's header name both ends, which only what someone without this radio's key has
   * to be able to receive needs (D77). What it carries is as private as ever. `written` is set on what
   * someone wrote, and not on what the app sends by itself.
   */
  send(
    payload: Uint8Array,
    destination: string,
    channel: number,
    open?: boolean,
    written?: boolean,
  ): string;
  received: readonly ReceivedItem[];
  sent: readonly SentItem[];
  forgetReceived(item: ReceivedItem): void;
  forgetSent(id: string): void;
}
export type ContactState = Readonly<{
  /** `ready` can send now, `waiting` has no key yet. */
  state: 'locked' | 'unsettled' | 'self' | 'waiting' | 'ready';
  /**
   * Someone uses a different key as this person. Anyone can claim that, so it is only a notice:
   * messages keep going to the key that is known, and a verified one only changes by scanning.
   */
  newKey: boolean;
  verified: boolean;
  /** Key requests sent since the last answer, and whether another goes out by itself. */
  asked: number;
  asking: boolean;
  /** When the last of them went out. */
  askedAt?: number;
  /** Whether asking again now would send another request. */
  canAsk: boolean;
}>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long after each request the next goes out by itself. After the last, only the person asks. */
export const ASK_WAITS = [10 * MINUTE, HOUR, 6 * HOUR];
export const ASK_AGAIN_MS = MINUTE;
export const MAX_ASKS_PER_HOUR = 12;
export const REPLY_GAP_MS = 50_000;
export const MAX_REPLIES_PER_CONTACT_HOUR = 4;
/** Strangers and known contacts have separate allowances, so one can't use up the other's. */
export const MAX_REPLIES_PER_HOUR = 8;
export const RECEIPT_DELAY_MS = 3000;
export const RECEIPT_GAP_MS = 15_000;
export const MAX_RECEIPTS_PER_CONTACT_HOUR = 60;
export const MAX_CONTACTS = 512;
export const MAX_WAITING = 64;
export const MAX_SENT = 256;
export const MAX_SEEN = 2048;
const MAX_HANDLED = 512;
const MAX_ASKED = 256;
const MAX_REPLIES_QUEUED = 16;
const MAX_OLD = 4;
const MAX_CACHE = 1024;
const RETRY_MS = 5000;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const ADDRESS_LABEL = encoder.encode('Reaper Mesh direct address');
/** People whose address keys a radio holds at once. */
export const MAX_ADDRESSES = 64;
/** A message nobody confirmed asks again for the person's key after this, in case it changed. */
export const PROBE_WAIT_MS = 6 * HOUR;
const NODE_PAIR = /^node-[0-9a-f]{16}\|node-[0-9a-f]{16}$/u;
const KEY = /^[0-9a-f]{64}$/u;
const pair = (me: string, them: string) => `${me}|${them}`;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const recent = (times: readonly number[], now: number) =>
  times.filter(at => at <= now && now - at < HOUR);
/** Time since, which a clock that was set back can't make negative and so block for good. */
const since = (at: number, now: number) => (at > now ? Infinity : now - at);

function cleanText(bytes: Uint8Array) {
  const text = decoder.decode(bytes);
  if (
    !text ||
    encoder.encode(text).length !== bytes.length ||
    /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text)
  )
    throw new Error('invalid message text');
  return text;
}

/** Whether a radio's header named both ends, which the message IDs from firmware v3 show. */
const openCarrier = (messageId: string) => /^0[0-9a-f]{31}_/u.test(messageId);

/** What an opened message holds. Without words or a reaction, only a newer app can read it. */
function readPlain(
  frame: Sealed,
  plain: Uint8Array,
): { text?: string; reaction?: Reaction; writtenAt?: number } | undefined {
  try {
    if (frame.kind === 'message' && frame.bare) return { text: cleanText(plain) };
  } catch {
    return undefined;
  }
  const content = decodeContent(plain);
  if (!content) return undefined;
  const { writtenAt } = content;
  if (content.kind === 'reaction') return { reaction: content, writtenAt };
  return content.kind === 'text' ? { text: content.text, writtenAt } : { writtenAt };
}

function validKeys(value: unknown): value is Keys {
  const keys = value as Keys;
  const good = (row: KeyPair) => KEY.test(row?.secret) && KEY.test(row?.publicKey);
  return (
    keys?.v === 1 &&
    typeof keys.radios === 'object' &&
    typeof keys.contacts === 'object' &&
    Object.entries(keys.radios).every(
      ([node, row]) => privateNode(node) === node && good(row) && (row.old ?? []).every(good),
    ) &&
    Object.entries(keys.contacts).every(
      ([id, row]) =>
        NODE_PAIR.test(id) &&
        KEY.test(row?.publicKey) &&
        (row.changed === undefined || KEY.test(row.changed)) &&
        [...(row.refused ?? []), ...(row.old ?? [])].every(key => KEY.test(key)),
    )
  );
}
function validMessages(value: unknown): value is Messages {
  const messages = value as Messages;
  return (
    messages?.v === 1 &&
    Array.isArray(messages.waiting) &&
    messages.waiting.every(
      row =>
        NODE_PAIR.test(pair(row?.me, row?.to)) &&
        typeof row.text === 'string' &&
        typeof row.id === 'string' &&
        typeof row.destination === 'string' &&
        Number.isInteger(row.channel),
    ) &&
    !!messages.sent &&
    typeof messages.sent === 'object'
  );
}
function validTraffic(value: unknown): value is Traffic {
  const traffic = value as Traffic;
  return (
    traffic?.v === 1 &&
    [traffic.seen, traffic.asked, traffic.receipts, traffic.receiptTimes].every(
      row => !!row && typeof row === 'object',
    ) &&
    [traffic.handled, traffic.askTimes, traffic.replies, traffic.replyTimes].every(Array.isArray)
  );
}
const EMPTY = {
  keys: (): Keys => ({ v: 1, radios: {}, contacts: {} }),
  messages: (): Messages => ({ v: 1, waiting: [], sent: {} }),
  traffic: (): Traffic => ({
    v: 1,
    seen: {},
    handled: [],
    asked: {},
    askTimes: [],
    replies: [],
    replyTimes: [],
    receipts: {},
    receiptTimes: {},
  }),
};

export class PrivateMessages {
  #crypto: SigningPrimitives;
  #store: PrivateStore;
  #now: () => number;
  #loaded = false;
  #keys = EMPTY.keys();
  #messages = EMPTY.messages();
  #traffic = EMPTY.traffic();
  /** Results by radio message, dropped whenever a key changes. */
  #cache = new Map<string, Opened>();
  /** Messages looked at since a key last changed, so they aren't read again on every pass. */
  #noticed = new Set<string>();
  /** Signatures already checked, since a screen asks again each time it is drawn. */
  #signatures = new Map<string, SignatureState>();
  /** The address keys last worked out, and the revision they are for. */
  #addresses: { me: string; revision: number; keys: { node: string; key: string }[] } | undefined;
  #retryAt = 0;
  /** Why the radio link last refused something. It is tried again shortly. */
  problem: string | undefined;
  /** Goes up when anything a screen could show changes. */
  revision = 0;
  /** Why private messages can't be used at all. Nothing is sent or replaced while this is set. */
  error: string | undefined;

  constructor(crypto: SigningPrimitives, store: PrivateStore, now: () => number = Date.now) {
    this.#crypto = crypto;
    this.#store = store;
    this.#now = now;
  }

  // ---- Storage ----

  /** Follows the app's lock. Damaged data is left alone and stops private messages (fail closed). */
  #load() {
    if (this.#loaded && !this.#store.unlocked) this.#clear();
    if (this.#loaded || !this.#store.unlocked) return this.#loaded;
    if (this.error) return false;
    try {
      const keys = this.#store.read('keys') ?? EMPTY.keys();
      const messages = this.#store.read('messages') ?? EMPTY.messages();
      const traffic = this.#store.read('traffic') ?? EMPTY.traffic();
      if (!validKeys(keys) || !validMessages(messages) || !validTraffic(traffic)) throw new Error();
      this.#keys = keys;
      this.#messages = messages;
      this.#traffic = traffic;
    } catch {
      this.error = 'Saved private message keys are damaged. They were kept, and nothing is sent.';
      return false;
    }
    this.#loaded = true;
    this.#changed();
    return true;
  }
  #clear() {
    this.#loaded = false;
    this.#keys = EMPTY.keys();
    this.#messages = EMPTY.messages();
    this.#traffic = EMPTY.traffic();
    this.#changed();
  }
  /** Reads everything again, after its protection changed or it was replaced. */
  reload() {
    this.error = undefined;
    this.#clear();
    this.#load();
  }
  #changed() {
    this.#cache.clear();
    this.#noticed.clear();
    this.#signatures.clear();
    this.#addresses = undefined;
    this.revision++;
  }
  /** Each change is saved before it counts, so a failed write leaves everything as it was. */
  #editKeys(edit: (next: Keys) => void) {
    const next = copy(this.#keys);
    edit(next);
    this.#store.write('keys', next);
    this.#keys = next;
    this.#changed();
  }
  #editMessages(edit: (next: Messages) => void) {
    const next = copy(this.#messages);
    edit(next);
    this.#store.write('messages', next);
    this.#messages = next;
    this.revision++;
  }
  #editTraffic(edit: (next: Traffic) => void) {
    const next = copy(this.#traffic);
    edit(next);
    this.#store.write('traffic', next);
    this.#traffic = next;
  }
  #require() {
    if (this.#load()) return;
    throw new Error(this.error ?? 'Unlock the app to use private messages.');
  }

  // ---- This radio's key ----

  #keyId(publicKey: string) {
    return bytesToHex(
      this.#crypto
        .hash(joinBytes(encoder.encode('Reaper Mesh key ID'), hexToBytes(publicKey)))
        .slice(0, KEY_ID_BYTES),
    );
  }
  #pairFrom(secret: Uint8Array): KeyPair {
    return { secret: bytesToHex(secret), publicKey: bytesToHex(this.#crypto.publicKey(secret)) };
  }
  /** Makes a radio's key the first time it connects. It isn't used until `settle`. */
  prepare(device: string) {
    const me = privateNode(device);
    if (!me || !this.#load() || this.#keys.radios[me]) return;
    const identity = this.#pairFrom(newSecret(this.#crypto));
    this.#editKeys(next => {
      next.radios[me] = { ...identity, at: this.#now() };
    });
  }
  /**
   * Where this radio's key stands. `unsettled` means it was just made, and the person hasn't said
   * whether they already use the radio with another device, which would then have a different key.
   */
  identity(device: string | undefined): 'locked' | 'missing' | 'unsettled' | 'ready' {
    if (!this.#load()) return 'locked';
    const identity = this.#keys.radios[privateNode(device) ?? ''];
    if (!identity) return 'missing';
    return identity.settled ? 'ready' : 'unsettled';
  }
  /** The person said that no other device has a key for this radio. */
  settle(device: string) {
    this.#require();
    const me = this.#identityOf(device).me;
    this.#editKeys(next => {
      next.radios[me].settled = true;
    });
  }
  #identityOf(device: string) {
    const me = privateNode(device);
    const identity = me ? this.#keys.radios[me] : undefined;
    if (!me || !identity) throw new Error('This radio has no private message key yet.');
    return { me, identity };
  }
  /** What someone else checks or adds by scanning. */
  contactCode(device: string) {
    this.#require();
    const { me, identity } = this.#identityOf(device);
    return { node: me, publicKey: identity.publicKey };
  }
  /** The private key, only for the person's own other device. Never log or save it. */
  exportKey(device: string) {
    this.#require();
    const { me, identity } = this.#identityOf(device);
    if (!identity.settled) throw new Error('Set up private messages for this radio first.');
    return { node: me, secret: identity.secret };
  }
  /** How a copied key compares with the one here, to ask before replacing it. */
  keyMatch(code: { node: string; secret: string }): 'none' | 'same' | 'different' {
    this.#require();
    const held = this.#keys.radios[code.node];
    if (!held) return 'none';
    return held.secret === code.secret ? 'same' : 'different';
  }
  /** Uses a key copied from the person's other device. One it replaces still opens older messages. */
  importKey(device: string, code: { node: string; secret: string }, replace = false) {
    this.#require();
    if (privateNode(device) !== code.node)
      throw new Error('This key is for a different radio. Connect that radio, then scan it again.');
    const match = this.keyMatch(code);
    const held = this.#keys.radios[code.node];
    if (match === 'different' && held.settled && !replace)
      throw new Error('This radio already has a different key here.');
    const identity = this.#pairFrom(hexToBytes(code.secret));
    this.#editKeys(next => {
      const old = [
        ...(match === 'different' && held.used
          ? [{ secret: held.secret, publicKey: held.publicKey }]
          : []),
        ...(held?.old ?? []).filter(row => row.secret !== identity.secret),
      ].slice(0, MAX_OLD);
      next.radios[code.node] = {
        ...identity,
        at: this.#now(),
        settled: true,
        used: true,
        ...(old.length ? { old } : {}),
      };
    });
  }

  // ---- Signatures and addresses ----

  /** Signs as a radio, once its key is ready to use. */
  signer(device: string | undefined): Signer | undefined {
    if (this.identity(device) !== 'ready') return undefined;
    const { identity } = this.#identityOf(device!);
    return message => sign(this.#crypto, hexToBytes(identity.secret), message);
  }
  /** What a signature says about who wrote a message that names `node` as its sender. */
  signature(device: string | undefined, node: string, signed: Signed | undefined): SignatureState {
    if (!signed) return 'unsigned';
    const me = privateNode(device),
      them = privateNode(node);
    if (!me || !them || !this.#load()) return 'locked';
    const id = `${me}|${them}|${bytesToHex(signed.signature)}`;
    const known = this.#signatures.get(id);
    if (known) return known;
    const by = (key: string) =>
      verifySignature(this.#crypto, hexToBytes(key), signed.message, signed.signature);
    let state: SignatureState;
    if (me === them) {
      const own = this.#keys.radios[me];
      const mine = [own, ...(own?.old ?? [])].filter(row => !!row);
      state = mine.some(row => by(row.publicKey)) ? 'verified' : 'different';
    } else {
      const contact = this.#contact(me, them);
      state = !contact
        ? 'unknown'
        : by(contact.publicKey)
          ? contact.verified
            ? 'verified'
            : 'known'
          : contact.old?.some(by)
            ? 'earlier'
            : 'different';
    }
    this.#signatures.set(id, state);
    if (this.#signatures.size > MAX_CACHE)
      this.#signatures.delete(this.#signatures.keys().next().value!);
    return state;
  }
  publicKey(device: string | undefined) {
    return this.identity(device) === 'ready'
      ? this.#identityOf(device!).identity.publicKey
      : undefined;
  }
  /** Remembers a key someone gave on a channel after being asked there. */
  learnOnChannel(device: string, node: string, publicKey: string) {
    const me = privateNode(device),
      them = privateNode(node);
    if (me && them && this.identity(device) === 'ready') this.#learn(me, them, publicKey, true);
  }
  /**
   * What the radio needs to recognize packets between it and each person without showing who they are
   * between (D77). The key says nothing about the messages themselves. People this one has written
   * with come first.
   */
  addressKeys(device: string | undefined): readonly { node: string; key: string }[] {
    const me = privateNode(device);
    if (!me || this.identity(device) !== 'ready') return [];
    if (this.#addresses?.me === me && this.#addresses.revision === this.revision)
      return this.#addresses.keys;
    const { identity } = this.#identityOf(me);
    const rank = (row: Contact) => (row.verified || row.used ? 1 : 0);
    const keys = Object.entries(this.#keys.contacts)
      .filter(([id]) => id.startsWith(`${me}|`))
      .sort(([, a], [, b]) => rank(b) - rank(a) || b.at - a.at)
      .slice(0, MAX_ADDRESSES)
      .map(([id, contact]) => {
        const node = id.split('|')[1];
        const ends = [
          { node: me, key: identity.publicKey },
          { node, key: contact.publicKey },
        ].sort((a, b) => (a.node < b.node ? -1 : 1));
        const shared = this.#crypto.sharedKey(
          hexToBytes(identity.secret),
          hexToBytes(contact.publicKey),
        );
        const digest = this.#crypto.hash(
          joinBytes(
            ADDRESS_LABEL,
            shared,
            ...ends.map(row => hexToBytes(row.node.slice(5))),
            ...ends.map(row => hexToBytes(row.key)),
          ),
        );
        return { node, key: bytesToHex(digest.slice(0, 32)) };
      });
    this.#addresses = { me, revision: this.revision, keys };
    return keys;
  }
  #markMutual(me: string, them: string) {
    const contact = this.#contact(me, them);
    if (!contact || contact.mutual) return;
    this.#editKeys(next => {
      next.contacts[pair(me, them)].mutual = true;
    });
  }
  /** Whether someone may not have this radio's key, so only a packet that names it reaches them. */
  needsOpen(device: string, node: string) {
    const me = privateNode(device),
      them = privateNode(node);
    return !!me && !!them && me !== them && !this.#contact(me, them)?.mutual;
  }

  // ---- Contacts ----

  #contact(me: string, them: string): Contact | undefined {
    return this.#keys.contacts[pair(me, them)];
  }
  contact(device: string | undefined, node: string): ContactState {
    const none = { verified: false, newKey: false, asked: 0, asking: false, canAsk: false };
    const identity = this.identity(device);
    if (identity === 'locked') return { ...none, state: 'locked' };
    if (identity !== 'ready') return { ...none, state: 'unsettled' };
    const me = privateNode(device)!,
      them = privateNode(node);
    if (me === them) return { ...none, state: 'self' };
    const contact = them ? this.#contact(me, them) : undefined;
    const row = this.#traffic.asked[pair(me, them ?? '')];
    const asked = row?.count ?? 0;
    return {
      state: contact ? 'ready' : 'waiting',
      newKey: !!contact?.changed,
      verified: !!contact?.verified,
      asked,
      asking: asked > 0 && asked <= ASK_WAITS.length,
      ...(asked ? { askedAt: row.at } : {}),
      canAsk: !contact && !!asked && since(row.at, this.#now()) >= ASK_AGAIN_MS,
    };
  }
  #putContact(next: Keys, id: string, contact: Contact) {
    const [me] = id.split('|');
    if (!next.contacts[id] && Object.keys(next.contacts).length >= MAX_CONTACTS) {
      // A stranger can announce any number of keys, so only ones nobody has used make room.
      const spare = Object.entries(next.contacts)
        .filter(([, row]) => !row.used && !row.verified)
        .sort(([, a], [, b]) => a.at - b.at)[0];
      if (!spare) return false;
      delete next.contacts[spare[0]];
    }
    next.contacts[id] = contact;
    return !!me;
  }
  /**
   * Remembers the first key heard for someone, and only reports a different one after that. Once the
   * person has kept the key they had, one that wasn't asked for says nothing more, or a stranger
   * could keep warning them until they gave in.
   */
  #learn(me: string, them: string, publicKey: string, asked: boolean) {
    if (me === them) return;
    const id = pair(me, them),
      contact = this.#contact(me, them);
    if (!this.#usable(publicKey)) return;
    if (!contact) {
      this.#editKeys(next => {
        this.#putContact(next, id, { publicKey, at: this.#now() });
      });
    } else if (contact.publicKey !== publicKey) {
      if (contact.changed === publicKey || contact.refused?.includes(publicKey)) return;
      if (!asked && contact.refused?.length) return;
      this.#editKeys(next => {
        next.contacts[id].changed = publicKey;
      });
    }
    this.#stopAsking(id);
  }
  /** Whether a public key gives a real shared secret, checked before it is remembered. */
  #usable(publicKey: string) {
    try {
      return this.#crypto
        .sharedKey(new Uint8Array(32).fill(0x55), hexToBytes(publicKey))
        .some(value => value !== 0);
    } catch {
      return false;
    }
  }
  #holdWaiting(me: string, them: string) {
    if (!this.#messages.waiting.some(row => row.me === me && row.to === them && !row.held)) return;
    this.#editMessages(next => {
      for (const row of next.waiting) if (row.me === me && row.to === them) row.held = true;
    });
  }
  #stopAsking(id: string) {
    if (!this.#traffic.asked[id]) return;
    this.#editTraffic(next => {
      delete next.asked[id];
    });
  }
  #adopt(me: string, them: string, publicKey: string, verified: boolean) {
    const id = pair(me, them),
      held = this.#contact(me, them);
    if (held && held.publicKey !== publicKey) this.#holdWaiting(me, them);
    this.#editKeys(next => {
      const old =
        held && held.publicKey !== publicKey
          ? [held.publicKey, ...(held.old ?? [])].filter(key => key !== publicKey)
          : held?.old;
      // One that was waiting for an answer has it now, so it isn't asked about again.
      const refused = [held?.changed, ...(held?.refused ?? [])].filter(
        (key): key is string => !!key && key !== publicKey,
      );
      const added = this.#putContact(next, id, {
        publicKey,
        at: held?.at ?? this.#now(),
        ...(verified ? { verified: true } : {}),
        ...(verified || held?.used ? { used: true } : {}),
        ...(held?.mutual && held.publicKey === publicKey ? { mutual: true } : {}),
        ...(old?.length ? { old: old.slice(0, MAX_OLD) } : {}),
        ...(refused.length ? { refused: refused.slice(0, MAX_OLD) } : {}),
      });
      if (!added) throw new Error('This app has too many contacts to add another key.');
    });
    this.#stopAsking(id);
  }
  /**
   * The person chose to use someone's new key. It isn't verified, and nothing written before is sent.
   * A verified key is only replaced by scanning the new one.
   */
  acceptChange(device: string, node: string) {
    this.#require();
    const me = privateNode(device)!,
      them = privateNode(node)!;
    const contact = this.#contact(me, them),
      changed = contact?.changed;
    if (changed && contact.verified) throw new Error('Scan their code to use a new key.');
    if (changed) this.#adopt(me, them, changed, false);
  }
  /** The person chose to stay with the key they had. The other one isn't asked about again. */
  refuseChange(device: string, node: string) {
    this.#require();
    const me = privateNode(device)!,
      them = privateNode(node)!;
    const changed = this.#contact(me, them)?.changed;
    if (!changed) return;
    this.#editKeys(next => {
      const contact = next.contacts[pair(me, them)];
      delete contact.changed;
      contact.refused = [changed, ...(contact.refused ?? [])].slice(0, MAX_OLD);
    });
  }
  /**
   * Checks a scanned contact code. A match, or a first key, is verified. A code that differs from the
   * key here changes nothing until the person says so with `replace`.
   */
  verify(
    device: string,
    code: { node: string; publicKey: string },
    replace = false,
  ): 'verified' | 'mismatch' {
    this.#require();
    const me = privateNode(device),
      them = privateNode(code.node);
    if (!me || !them) throw new Error('Connect your radio before checking a code.');
    if (me === them) throw new Error("This is your own radio's code.");
    if (!this.#usable(code.publicKey)) throw new Error('This code is invalid.');
    const contact = this.#contact(me, them);
    if (contact && contact.publicKey !== code.publicKey && !replace) return 'mismatch';
    this.#adopt(me, them, code.publicKey, true);
    return 'verified';
  }

  // ---- Sending ----

  /** Why nothing can be written to this person now. Waiting for their key is not a reason. */
  sendBlock(device: string | undefined, node: string): string | undefined {
    if (this.error) return this.error;
    const { state } = this.contact(device, node);
    if (state === 'locked') return 'Unlock the app to send private messages.';
    if (state === 'unsettled') return 'Set up private messages for this radio first.';
    if (!privateNode(node)) return "This radio's ID can't be used for private messages.";
    return undefined;
  }
  /** Takes a message to send, now if their key is known, otherwise once it arrives. */
  send(device: string, destination: string, channel: number, text: string) {
    this.#require();
    const blocked = this.sendBlock(device, destination);
    if (blocked) throw new Error(blocked);
    const bytes = encoder.encode(text);
    if (!bytes.length || bytes.length > MAX_PRIVATE_TEXT_BYTES || cleanText(bytes) !== text)
      throw new Error(`Private messages must be 1 to ${MAX_PRIVATE_TEXT_BYTES} bytes.`);
    if (this.#messages.waiting.length >= MAX_WAITING)
      throw new Error(`${MAX_WAITING} messages are already waiting. Cancel one first.`);
    const me = privateNode(device)!,
      to = privateNode(destination)!;
    const id = bytesToHex(this.#crypto.random(8));
    this.#editMessages(next => {
      next.waiting.push({ id, me, to, destination, channel, text, at: this.#now() });
    });
    if (this.contact(device, destination).state === 'waiting') this.askAgain(device, destination);
    return id;
  }
  /** What is waiting to go out from this radio, oldest first. */
  waiting(device: string | undefined): readonly WaitingMessage[] {
    if (!this.#load()) return [];
    const me = privateNode(device);
    return this.#messages.waiting.filter(row => row.me === me);
  }
  cancel(id: string) {
    this.#require();
    this.cancelWhere(row => row.id === id);
  }
  /** Drops everything waiting for one person, or on one channel, when it is deleted here. */
  cancelWhere(matches: (row: WaitingMessage) => boolean) {
    if (!this.#load()) return;
    const gone = this.#messages.waiting.filter(matches);
    if (!gone.length) return;
    this.#editMessages(next => {
      next.waiting = next.waiting.filter(row => !gone.some(item => item.id === row.id));
    });
    for (const { me, to } of gone)
      if (!this.#messages.waiting.some(row => row.me === me && row.to === to))
        this.#stopAsking(pair(me, to));
  }
  /** Sends a message that was held when the person changed their key. Only for someone who was asked. */
  release(id: string) {
    this.#require();
    this.#editMessages(next => {
      for (const row of next.waiting) if (row.id === id) delete row.held;
    });
  }
  /** Asks someone for their key, to check a signature with, without writing to them. */
  askForKey(device: string, node: string, channel = 0) {
    this.#require();
    const me = privateNode(device),
      them = privateNode(node);
    if (!me || !them || me === them || this.contact(device, node).state !== 'waiting') return;
    if (this.#traffic.asked[pair(me, them)]) this.askAgain(device, node);
    this.#wantKey(pair(me, them), them, channel);
    this.revision++;
  }
  /** Lets one more key request go out soon, for a person who asks or writes again. */
  askAgain(device: string, node: string) {
    const me = privateNode(device),
      them = privateNode(node);
    if (!me || !them || !this.#load()) return;
    const asked = this.#traffic.asked[pair(me, them)];
    if (!asked || since(asked.at, this.#now()) < ASK_AGAIN_MS) return;
    this.#editTraffic(next => {
      delete next.asked[pair(me, them)];
    });
    this.revision++;
  }
  /** The words of a message this app sent, since nobody can open their own private message later. */
  sentText(id: string): SentMessage | undefined {
    return this.#load() ? this.#messages.sent[id] : undefined;
  }
  /** Drops the words of messages that are no longer shown. */
  forgetSent(matches: (id: string) => boolean) {
    if (!this.#load() || !Object.keys(this.#messages.sent).some(matches)) return;
    this.#editMessages(next => {
      for (const id of Object.keys(next.sent)) if (matches(id)) delete next.sent[id];
    });
  }

  /** People here with a known key who the person has written with or checked, not just heard of. */
  people(device: string | undefined): readonly string[] {
    const me = privateNode(device);
    if (!me || this.identity(device) !== 'ready') return [];
    return Object.entries(this.#keys.contacts)
      .filter(([id, row]) => id.startsWith(`${me}|`) && (row.used || row.verified))
      .map(([id]) => id.split('|')[1]);
  }
  /**
   * A private message to send now, for what isn't kept, such as a position or a reaction. Undefined
   * while it can't be private, because their key isn't known or this radio isn't set up.
   */
  sealNow(
    device: string,
    node: string,
    channel: number,
    content: string | Content,
  ): Uint8Array | undefined {
    const me = privateNode(device),
      them = privateNode(node);
    if (!me || !them || this.contact(device, node).state !== 'ready') return undefined;
    this.#markUsed(me, them);
    return this.#seal(
      'message',
      me,
      them,
      channel,
      encodeContent(
        typeof content === 'string'
          ? { kind: 'text', text: content, writtenAt: this.#now() }
          : content,
      ),
      this.#contact(me, them)!.publicKey,
    );
  }

  #seal(
    kind: 'message' | 'receipt',
    me: string,
    them: string,
    channel: number,
    plain: Uint8Array,
    recipient: string,
  ) {
    const { identity } = this.#identityOf(me);
    const header = sealedHeader(kind, this.#keyId(identity.publicKey), this.#keyId(recipient));
    const { message } = noiseSeal(this.#crypto, {
      prologue: privatePrologue(header, channel, me, them),
      secret: hexToBytes(identity.secret),
      recipient: hexToBytes(recipient),
      plain,
    });
    return joinBytes(header, message);
  }

  // ---- Receiving ----

  /**
   * Opens a received private message. The same one always gives the same answer. Opening it the first
   * time is recorded before its text is returned, and queues a receipt.
   */
  open(item: ReceivedItem): Opened {
    const fail = (state: OpenedState): Opened => ({ state, text: '' });
    if (!this.#load()) return fail('locked');
    const cacheKey = `${item.device}|${item.origin}|${item.messageId}`;
    const cached = this.#cache.get(cacheKey);
    if (cached) return cached;
    const result = this.#open(item, fail);
    if (result.state !== 'unsaved') {
      this.#cache.set(cacheKey, result);
      if (this.#cache.size > MAX_CACHE) this.#cache.delete(this.#cache.keys().next().value!);
    }
    return result;
  }
  #open(item: ReceivedItem, fail: (state: OpenedState) => Opened): Opened {
    const frame = item.payloadHex ? parsePrivateFrame(hexToBytes(item.payloadHex)) : undefined;
    const me = privateNode(item.device),
      them = privateNode(item.origin);
    if (!frame || frame.kind !== 'message') return fail('unsupported');
    if (!me || !them || privateNode(item.destination) !== me) return fail('invalid');
    if (!this.#keys.radios[me]) return fail('other-key');
    const opened = this.#unseal(frame, me, them, item.channel);
    if (typeof opened === 'string') return fail(opened);
    const read = readPlain(frame, opened.plain);
    if (!read) return fail('invalid');
    const { text, reaction, writtenAt } = read;
    const prior = this.#seenAs(me, them, frame);
    const carrier = this.#carrier(item);
    // A recording of a position or a reaction is told by the time in it, so whatever keeps those gets it
    // and drops it.
    const dated = !!reaction || (text !== undefined && isLocationText(text));
    if (prior && prior !== carrier && !dated) return fail('replay');
    if (!prior) {
      if (opened.retired) return fail('changed-key');
      if (!this.#keys.radios[me].settled) return fail('unsettled');
      try {
        // Neither gets a receipt: a position is sent again anyway, and a reaction isn't worth one. Its
        // own time shows a recording of one, so it doesn't push messages out of the record either. One
        // whose header still names both ends gets a receipt, which tells the sender that this app has
        // their key.
        const settled = this.#contact(me, them)?.mutual && !openCarrier(item.messageId);
        if (dated && (settled || me === them)) this.#markUsed(me, them);
        else this.#record(me, them, frame, carrier, item);
        this.#markMutual(me, them);
      } catch {
        return fail('unsaved');
      }
    }
    if (reaction) return { state: 'control', text: '', writtenAt, reaction };
    // From a newer app. It arrived safely, and only a newer app can say what it is.
    if (text === undefined) return { state: 'unsupported', text: '', writtenAt };
    return { state: 'decrypted', text, ...(writtenAt === undefined ? {} : { writtenAt }) };
  }
  /**
   * Opens one this app accepted earlier and kept, such as a map item, when the radio message that
   * carried it is gone. It records nothing, so it must not be used for something just received.
   */
  openSaved(item: Omit<ReceivedItem, 'messageId'>): string | undefined {
    const frame = item.payloadHex ? parsePrivateFrame(hexToBytes(item.payloadHex)) : undefined;
    const me = privateNode(item.device),
      them = privateNode(item.origin);
    if (!this.#load() || frame?.kind !== 'message' || !me || !them || !this.#keys.radios[me])
      return undefined;
    const opened = this.#unseal(frame, me, them, item.channel);
    return typeof opened === 'string' ? undefined : readPlain(frame, opened.plain)?.text;
  }
  /** One radio message, whichever way its sender's ID is written. */
  #carrier(item: ReceivedItem) {
    const name = `${privateNode(item.origin)}:${item.messageId}`;
    return bytesToHex(this.#crypto.hash(encoder.encode(name)).slice(0, 8));
  }
  /** Which radio message first carried this one, if it was opened before. */
  #seenAs(me: string, them: string, frame: Sealed) {
    const id = frame.ephemeral.slice(0, 32);
    return this.#traffic.seen[pair(me, them)]?.find(row => row[0] === id)?.[1];
  }
  #record(me: string, them: string, frame: Sealed, carrier: string, item?: ReceivedItem) {
    const id = pair(me, them);
    this.#editTraffic(next => {
      (next.seen[id] ??= []).push([frame.ephemeral.slice(0, 32), carrier]);
      let total = Object.values(next.seen).reduce((sum, rows) => sum + rows.length, 0);
      // The busiest contact gives up its own oldest, so nobody can push out another's record.
      while (total-- > MAX_SEEN) {
        const busiest = Object.entries(next.seen).reduce((a, b) =>
          b[1].length > a[1].length ? b : a,
        );
        busiest[1].shift();
      }
      if (!item || me === them) return;
      const receipt = (next.receipts[id] ??= {
        destination: item.origin,
        channel: item.channel,
        at: this.#now(),
        references: [],
      });
      receipt.channel = item.channel;
      if (!receipt.references.includes(frame.reference)) receipt.references.push(frame.reference);
      receipt.references = receipt.references.slice(-4 * MAX_RECEIPT_REFERENCES);
    });
    if (me !== them && !this.#contact(me, them)?.used)
      this.#editKeys(next => {
        const contact = next.contacts[id];
        if (contact) contact.used = true;
      });
  }
  /**
   * Finds the two keys a sealed frame names and opens it. `retired` is a sender's key that the person
   * has since replaced, which only still opens what was opened before.
   */
  #unseal(
    frame: Sealed,
    me: string,
    them: string,
    channel: number,
  ):
    | { plain: Uint8Array; retired: boolean }
    | 'other-key'
    | 'sender-unknown'
    | 'changed-key'
    | 'invalid' {
    const identity = this.#keys.radios[me];
    const mine = [identity, ...(identity.old ?? [])].filter(
      row => this.#keyId(row.publicKey) === frame.recipientKeyId,
    );
    if (!mine.length) return 'other-key';
    const contact = this.#contact(me, them);
    // A note to this radio comes back from itself, under any key it has had.
    const current =
      me === them
        ? [identity, ...(identity.old ?? [])].map(row => row.publicKey)
        : contact
          ? [contact.publicKey]
          : [];
    const named = (keys: readonly string[]) =>
      keys.filter(key => this.#keyId(key) === frame.senderKeyId);
    const attempt = (keys: readonly string[]) => {
      for (const own of mine)
        for (const key of keys)
          try {
            return noiseOpen(this.#crypto, {
              prologue: privatePrologue(frame.header, channel, them, me),
              secret: hexToBytes(own.secret),
              sender: hexToBytes(key),
              message: frame.noise,
            }).plain;
          } catch {
            // Not from this key, or changed on the way.
          }
      return undefined;
    };
    if (!current.length) return 'sender-unknown';
    if (named(current).length) {
      const plain = attempt(named(current));
      return plain ? { plain, retired: false } : 'invalid';
    }
    const plain = attempt(named(contact?.old ?? []));
    return plain ? { plain, retired: true } : 'changed-key';
  }

  // ---- The radio ----

  /**
   * One pass over a connected radio: reads what arrived, then sends at most one thing, so the person's
   * own messages, key traffic and receipts take turns. Never throws for something a stranger sent.
   */
  tick(link: PrivateLink) {
    if (!link.device || !this.#load()) return;
    const me = privateNode(link.device);
    if (!me) return;
    this.prepare(link.device);
    const mine = link.sent.filter(row => row.device === link.device);
    this.#settleUploads(me, mine);
    this.#probe(me, mine);
    if (this.#keys.radios[me]?.settled) {
      for (const item of link.received)
        if (item.device === link.device && item.payloadHex) this.#receive(me, item, link);
      this.#sendOne(me, link);
    }
    for (const row of mine)
      if (
        !['receiving', 'queued', 'transmitted'].includes(row.state) &&
        isPrivateControl(row.payloadHex)
      )
        link.forgetSent(row.id);
  }
  /**
   * Asks someone for their key again when their radio didn't confirm a message, now and then. If they
   * have a new phone or browser, their radio can't recognize what the old key hides, so nothing else
   * would ever tell this app. An answer with the same key changes nothing.
   */
  #probe(me: string, sent: readonly SentItem[]) {
    const now = this.#now();
    for (const row of sent) {
      if (row.state !== 'failed' && row.state !== 'unknown') continue;
      const kept = this.#messages.sent[row.id];
      if (!kept || kept.me !== me || kept.result || kept.probed) continue;
      this.#editMessages(next => {
        next.sent[row.id].probed = true;
      });
      const id = pair(me, kept.to),
        asked = this.#traffic.asked[id];
      if (!this.#contact(me, kept.to) || (asked && since(asked.at, now) < PROBE_WAIT_MS)) continue;
      this.#editTraffic(next => {
        next.asked[id] = {
          count: ASK_WAITS.length,
          at: 0,
          destination: kept.to,
          channel: 0,
        };
      });
      return;
    }
  }
  /** Finishes a message whose upload was recorded by the radio link but not yet here. */
  #settleUploads(me: string, sent: readonly SentItem[]) {
    if (!this.#messages.waiting.some(row => row.me === me && row.reference)) return;
    this.#editMessages(next => {
      for (const row of next.waiting) {
        if (row.me !== me || !row.reference) continue;
        const upload = sent.find(item => {
          const frame = item.payloadHex?.startsWith('524d4503')
            ? parsePrivateFrame(hexToBytes(item.payloadHex))
            : undefined;
          return frame?.kind === 'message' && frame.reference === row.reference;
        });
        if (!upload) {
          // It never reached the link's journal, which is written before the radio, so it can go now.
          delete row.reference;
          continue;
        }
        const frame = parsePrivateFrame(hexToBytes(upload.payloadHex!)) as Sealed;
        this.#keepSent(next, upload.id, row, frame);
        row.id = '';
      }
      next.waiting = next.waiting.filter(row => row.id);
    });
  }
  #keepSent(next: Messages, id: string, row: WaitingMessage, frame: Sealed) {
    next.sent[id] = {
      me: row.me,
      to: row.to,
      text: row.text,
      reference: frame.reference,
      keyId: frame.recipientKeyId,
    };
    for (const old of Object.keys(next.sent).slice(0, -MAX_SENT)) delete next.sent[old];
  }

  #receive(me: string, item: ReceivedItem, link: PrivateLink) {
    if (!item.payloadHex!.startsWith('524d4503')) return;
    const key = `${item.origin}|${item.messageId}`;
    if (this.#noticed.has(key)) return;
    const frame = parsePrivateFrame(hexToBytes(item.payloadHex!));
    if (!frame) return;
    if (frame.kind === 'message') {
      this.#noticeMessage(me, item, frame);
      this.#noticed.add(key);
      return;
    }
    const carrier = this.#carrier(item);
    const them = privateNode(item.origin);
    if (!this.#traffic.handled.includes(carrier)) {
      // Only what was sent to this radio alone counts. An answer to a broadcast would flood the air.
      if (them && them !== me && privateNode(item.destination) === me) {
        try {
          this.#control(me, them, item, frame, carrier);
        } catch {
          return; // Couldn't be saved, so it is looked at again.
        }
      }
      this.#editTraffic(next => {
        next.handled = [...next.handled, carrier].slice(-MAX_HANDLED);
      });
    }
    link.forgetReceived(item);
  }
  /** What a message that can't be opened leads to: asking for a key, or telling its sender. */
  #noticeMessage(me: string, item: ReceivedItem, frame: Sealed) {
    const them = privateNode(item.origin);
    const { state } = this.open(item);
    if (!them || them === me) return;
    if (state !== 'sender-unknown' && state !== 'changed-key' && state !== 'other-key') return;
    // Once for each message, or one that can never be read would keep asking.
    const carrier = this.#carrier(item);
    if (this.#traffic.handled.includes(carrier)) return;
    this.#editTraffic(next => {
      next.handled = [...next.handled, carrier].slice(-MAX_HANDLED);
    });
    const contact = this.#contact(me, them);
    if (state !== 'other-key') {
      const known = [contact?.changed, ...(contact?.refused ?? []), ...(contact?.old ?? [])];
      if (!known.some(key => key && this.#keyId(key) === frame.senderKeyId))
        this.#wantKey(pair(me, them), item.origin, item.channel);
    } else {
      this.#editTraffic(next => {
        this.#queueReply(next, {
          me,
          to: them,
          destination: item.origin,
          channel: item.channel,
          kind: 'unreadable',
          data: frame.recipientKeyId + frame.reference,
          ...(contact ? { known: true } : {}),
          at: this.#now(),
        });
      });
    }
  }
  #control(
    me: string,
    them: string,
    item: ReceivedItem,
    frame: Exclude<PrivateFrame, { kind: 'message' }>,
    carrier: string,
  ) {
    const id = pair(me, them);
    if (frame.kind === 'keyRequest') {
      const known = !!this.#contact(me, them);
      this.#learn(me, them, frame.publicKey, !!this.#traffic.asked[id]);
      this.#editTraffic(next =>
        this.#queueReply(next, {
          me,
          to: them,
          destination: item.origin,
          channel: item.channel,
          kind: 'keyAnswer',
          ...(known ? { known: true } : {}),
          at: this.#now(),
        }),
      );
    } else if (frame.kind === 'keyAnswer') {
      // Nobody asked, so it could only be someone trying to plant a key.
      if (this.#traffic.asked[id]) this.#learn(me, them, frame.publicKey, true);
    } else if (frame.kind === 'unreadable') {
      const entry = Object.entries(this.#messages.sent).find(
        ([, row]) =>
          row.me === me &&
          row.to === them &&
          row.reference === frame.reference &&
          row.keyId === frame.recipientKeyId,
      );
      if (!entry || entry[1].result) return;
      this.#editMessages(next => {
        next.sent[entry[0]].result = 'unreadable';
      });
      // Only a hint, since anyone could have sent it. Asking finds out, and changes no key by itself.
      this.#wantKey(id, item.origin, item.channel);
    } else {
      const opened = this.#unseal(frame, me, them, item.channel);
      if (typeof opened === 'string' || opened.retired || this.#seenAs(me, them, frame)) return;
      const references = bytesToHex(opened.plain).match(
        new RegExp(`.{${2 * REFERENCE_BYTES}}`, 'g'),
      )!;
      this.#record(me, them, frame, carrier);
      this.#markMutual(me, them);
      this.#editMessages(next => {
        for (const row of Object.values(next.sent))
          if (row.me === me && row.to === them && references.includes(row.reference))
            row.result = 'delivered';
      });
    }
  }
  #queueReply(next: Traffic, reply: Reply) {
    // One of each kind per person is enough, however often they ask. A hint names one message, so the
    // newest takes the place of one that is still waiting to go.
    const same = next.replies.find(
      row => row.me === reply.me && row.to === reply.to && row.kind === reply.kind,
    );
    if (!same) next.replies = [...next.replies, reply].slice(-MAX_REPLIES_QUEUED);
    else if (reply.kind === 'unreadable')
      next.replies = next.replies.map(row => (row === same ? reply : row));
  }
  /** Notes that someone's key is wanted. `#nextAsk` decides when the request goes. */
  #wantKey(id: string, destination: string, channel: number) {
    if (this.#traffic.asked[id]) return;
    this.#editTraffic(next => {
      next.asked[id] = { count: 0, at: 0, destination, channel };
      const asked = Object.keys(next.asked);
      for (const old of asked.slice(0, Math.max(0, asked.length - MAX_ASKED)))
        delete next.asked[old];
    });
  }

  #sendOne(me: string, link: PrivateLink) {
    if (!link.canSend || (this.#retryAt > this.#now() && this.#retryAt - this.#now() <= RETRY_MS))
      return;
    try {
      if (!this.#sendWaiting(me, link) && !this.#sendReply(me, link) && !this.#sendAsk(me, link))
        this.#sendReceipt(me, link);
      this.problem = undefined;
    } catch (error) {
      this.problem = error instanceof Error ? error.message : String(error);
      this.#retryAt = this.#now() + RETRY_MS;
    }
  }
  #sendWaiting(me: string, link: PrivateLink) {
    const row = this.#messages.waiting.find(item => {
      if (item.me !== me || item.held) return false;
      return item.to === me || !!this.#contact(me, item.to);
    });
    if (!row) return false;
    const recipient =
      row.to === me ? this.#keys.radios[me].publicKey : this.#contact(me, row.to)!.publicKey;
    const payload = this.#seal(
      'message',
      me,
      row.to,
      row.channel,
      encodeContent({ kind: 'text', text: row.text, writtenAt: row.at }),
      recipient,
    );
    const frame = parsePrivateFrame(payload) as Sealed;
    // Its words can't be read back from what is sent, so they are saved before anything goes out.
    this.#editMessages(next => {
      next.waiting.find(item => item.id === row.id)!.reference = frame.reference;
    });
    this.#markUsed(me, row.to);
    const open = row.to !== me && this.needsOpen(me, row.to);
    const id = link.send(payload, row.destination, row.channel, open, true);
    this.#editMessages(next => {
      this.#keepSent(next, id, row, frame);
      next.waiting = next.waiting.filter(item => item.id !== row.id);
    });
    return true;
  }
  #markUsed(me: string, them?: string) {
    const contact = them && this.#contact(me, them);
    if (this.#keys.radios[me].used && (!contact || contact.used)) return;
    this.#editKeys(next => {
      next.radios[me].used = true;
      if (contact) next.contacts[pair(me, them)].used = true;
    });
  }
  #sendReply(me: string, link: PrivateLink) {
    const now = this.#now();
    const times = this.#traffic.replyTimes.filter(row => row[1] <= now && now - row[1] < HOUR);
    const ready: Reply[] = [];
    const keep: Reply[] = [];
    for (const reply of this.#traffic.replies) {
      if (reply.me !== me) {
        keep.push(reply);
        continue;
      }
      const id = pair(me, reply.to);
      const theirs = times.filter(row => row[0].startsWith(id));
      const group = reply.known ? 1 : 0;
      // Over an hourly limit it is dropped, not saved up, so a flood leaves nothing behind to send.
      if (
        theirs.length >= MAX_REPLIES_PER_CONTACT_HOUR ||
        times.filter(row => row[2] === group).length >= MAX_REPLIES_PER_HOUR
      )
        continue;
      // Too soon after the last of its kind, it waits. One waits per person and kind at most. A hint
      // leads straight to a request that needs an answer, so the two don't hold each other up.
      if (theirs.some(row => row[0] === `${id}|${reply.kind}` && now - row[1] < REPLY_GAP_MS)) {
        keep.push(reply);
        continue;
      }
      (ready.length ? keep : ready).push(reply);
    }
    const [reply] = ready;
    if (!reply && keep.length === this.#traffic.replies.length) return false;
    this.#editTraffic(next => {
      next.replies = keep;
      next.replyTimes = reply
        ? [...times, [`${pair(me, reply.to)}|${reply.kind}`, now, reply.known ? 1 : 0]]
        : times;
    });
    if (!reply) return false;
    if (reply.kind === 'keyAnswer') {
      this.#markUsed(me);
      link.send(
        keyFrame('keyAnswer', this.#keys.radios[me].publicKey),
        reply.destination,
        reply.channel,
        true,
      );
    } else
      link.send(
        unreadableFrame(
          reply.data!.slice(0, 2 * KEY_ID_BYTES),
          reply.data!.slice(2 * KEY_ID_BYTES),
        ),
        reply.destination,
        reply.channel,
        true,
      );
    return true;
  }
  #sendAsk(me: string, link: PrivateLink) {
    const now = this.#now();
    for (const row of this.#messages.waiting)
      if (row.me === me && row.to !== me && !this.#contact(me, row.to))
        this.#wantKey(pair(me, row.to), row.destination, row.channel);
    const asks = recent(this.#traffic.askTimes, now);
    if (asks.length >= MAX_ASKS_PER_HOUR) return false;
    const next = Object.entries(this.#traffic.asked).find(
      ([id, row]) =>
        id.startsWith(`${me}|`) &&
        (row.count === 0 ||
          (row.count <= ASK_WAITS.length && since(row.at, now) >= ASK_WAITS[row.count - 1])),
    );
    if (!next) return false;
    const [id, row] = next;
    // Counted first, so a crash can only mean one request fewer.
    this.#editTraffic(traffic => {
      traffic.asked[id] = { ...row, count: row.count + 1, at: now };
      traffic.askTimes = [...asks, now];
    });
    this.#markUsed(me);
    this.revision++;
    link.send(
      keyFrame('keyRequest', this.#keys.radios[me].publicKey),
      row.destination,
      row.channel,
      true,
    );
    return true;
  }
  #sendReceipt(me: string, link: PrivateLink) {
    const now = this.#now();
    const due = Object.entries(this.#traffic.receipts).find(([id, row]) => {
      if (!id.startsWith(`${me}|`) || since(row.at, now) < RECEIPT_DELAY_MS) return false;
      const contact = this.#keys.contacts[id];
      const times = recent(this.#traffic.receiptTimes[id] ?? [], now);
      return (
        !!contact &&
        times.length < MAX_RECEIPTS_PER_CONTACT_HOUR &&
        !times.some(at => now - at < RECEIPT_GAP_MS)
      );
    });
    if (!due) return;
    const [id, row] = due;
    const references = row.references.slice(0, MAX_RECEIPT_REFERENCES);
    const payload = this.#seal(
      'receipt',
      me,
      id.split('|')[1],
      row.channel,
      hexToBytes(references.join('')),
      this.#keys.contacts[id].publicKey,
    );
    this.#editTraffic(next => {
      const rest = row.references.slice(references.length);
      if (rest.length) next.receipts[id].references = rest;
      else delete next.receipts[id];
      next.receiptTimes = Object.fromEntries(
        Object.entries(next.receiptTimes)
          .map(([key, times]) => [key, recent(times, now)] as const)
          .filter(([, times]) => times.length),
      );
      (next.receiptTimes[id] ??= []).push(now);
    });
    this.#markUsed(me);
    link.send(payload, row.destination, row.channel);
  }
}
