/**
 * Getting the keys that signatures on an encrypted channel are checked with (D79). When someone here
 * signs with a key this app doesn't know, it asks on the channel, encrypted like everything else there,
 * and everyone on it hears the answer. So one question serves the whole channel, and nobody outside
 * learns who is on it. Each app supplies the channel's cryptography, and nothing here is saved.
 */
import type { Content, UnknownContent } from '../protocol/content.ts';
import { hexToBytes, privateNode } from '../protocol/private-message.ts';
import type { Signed } from './channel-messages.ts';
import type { PrivateLink, PrivateMessages, ReceivedItem } from './private-messages.ts';
import { verifySignature, type SigningPrimitives } from './signing.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** How long after each question the next goes out. After the last, it waits for a new session. */
export const CHANNEL_ASK_WAITS = [2 * MINUTE, 30 * MINUTE, 6 * HOUR];
export const MAX_CHANNEL_ASKS_PER_HOUR = 6;
/** One answer reaches everyone on the channel, so another soon after helps nobody. */
export const CHANNEL_ANSWER_GAP_MS = 5 * MINUTE;
/** Everyone hears the same message at once, so each waits a different time before asking. */
const ASK_DELAY = [5 * SECOND, 20 * SECOND] as const;
const ANSWER_DELAY = [1 * SECOND, 4 * SECOND] as const;
/** Checking a signature takes a phone a moment, so a full inbox is gone through a few at a time. */
const MAX_CHECKS_PER_TICK = 3;
const MAX_WANTS = 64;
const MAX_DONE = 1024;

type Want = { device: string; channel: number; node: string; at: number; asks: number };
export type ChannelReading = Readonly<{ content: Content | UnknownContent; signed?: Signed }>;
export type ChannelKeyLink = Pick<
  PrivateLink,
  'device' | 'canSend' | 'send' | 'received' | 'sent' | 'forgetReceived' | 'forgetSent'
> &
  Readonly<{
    /** What a message on a private channel holds, or undefined if this app can't read it now. */
    read(item: ReceivedItem): ChannelReading | undefined;
    /** Seals content for a channel this radio is on, or undefined without its key. */
    seal(channel: number, content: Content): Uint8Array | undefined;
  }>;

export class ChannelKeys {
  #crypto: SigningPrimitives;
  #engine: PrivateMessages;
  #now: () => number;
  #wants = new Map<string, Want>();
  #answers = new Map<string, number>();
  #answered = new Map<string, number>();
  #askTimes: number[] = [];
  #done = new Set<string>();
  #sent = new Set<string>();
  #checks = 0;

  constructor(crypto: SigningPrimitives, engine: PrivateMessages, now: () => number = Date.now) {
    this.#crypto = crypto;
    this.#engine = engine;
    this.#now = now;
  }
  #delay([least, most]: readonly [number, number]) {
    const [a, b] = this.#crypto.random(2);
    return least + ((most - least) * (a * 256 + b)) / 65535;
  }
  /** Reads what arrived, then sends at most one thing. Never throws for something a stranger sent. */
  tick(link: ChannelKeyLink) {
    const { device } = link;
    if (!device) return;
    this.#checks = 0;
    for (const item of link.received)
      if (item.device === device && item.channel !== 0 && item.payloadHex)
        this.#receive(item, link);
    for (const row of link.sent)
      if (this.#sent.has(row.id) && !['receiving', 'queued'].includes(row.state)) {
        this.#sent.delete(row.id);
        link.forgetSent(row.id);
      }
    if (link.canSend) this.#answer(device, link) || this.#ask(device, link);
  }
  #receive(item: ReceivedItem, link: ChannelKeyLink) {
    const key = `${item.origin}|${item.messageId}`;
    if (this.#done.has(key)) return;
    const read = link.read(item);
    if (!read || (read.signed && this.#checks++ >= MAX_CHECKS_PER_TICK)) return;
    this.#done.add(key);
    if (this.#done.size > MAX_DONE) this.#done.delete(this.#done.values().next().value!);
    const { content, signed } = read;
    const me = privateNode(item.device),
      them = privateNode(item.origin);
    const now = this.#now();
    if (content.kind === 'keyWanted' || content.kind === 'myKey') {
      if (me && them && me !== them) {
        const place = `${me}|${item.channel}`;
        if (content.kind === 'myKey') this.#learn(item, them, content.publicKey, signed);
        else if (content.node === me) {
          const last = this.#answered.get(place);
          if (last === undefined || now - last >= CHANNEL_ANSWER_GAP_MS)
            if (!this.#answers.has(place))
              this.#answers.set(place, now + this.#delay(ANSWER_DELAY));
        } else {
          // Someone else asked first, and the answer is for everyone.
          const want = this.#wants.get(`${place}|${content.node}`);
          if (want) want.at = Math.max(want.at, now + MINUTE);
        }
      }
      link.forgetReceived(item);
      return;
    }
    if (!me || !them || me === them || !signed) return;
    const state = this.#engine.signature(item.device, them, signed);
    if (state !== 'unknown' && state !== 'different') return;
    const id = `${me}|${item.channel}|${them}`;
    if (this.#wants.has(id)) return;
    this.#wants.set(id, {
      device: item.device,
      channel: item.channel,
      node: them,
      at: now + this.#delay(ASK_DELAY),
      asks: 0,
    });
    if (this.#wants.size > MAX_WANTS) this.#wants.delete(this.#wants.keys().next().value!);
  }
  /** The answer is signed with the key it gives, so nobody can hand out a key they don't hold. */
  #learn(item: ReceivedItem, node: string, publicKey: string, signed: Signed | undefined) {
    if (
      !signed ||
      !verifySignature(this.#crypto, hexToBytes(publicKey), signed.message, signed.signature)
    )
      return;
    const id = `${privateNode(item.device)}|${item.channel}|${node}`;
    const unknown = this.#engine.contact(item.device, node).state === 'waiting';
    // One nobody asked for only counts for someone who has no key here yet.
    if (!unknown && !this.#wants.has(id)) return;
    this.#engine.learnOnChannel(item.device, node, publicKey);
    this.#wants.delete(id);
  }
  #answer(device: string, link: ChannelKeyLink) {
    const now = this.#now();
    for (const [place, at] of this.#answers) {
      const [me, channel] = place.split('|');
      if (me !== privateNode(device) || at > now) continue;
      const publicKey = this.#engine.publicKey(device);
      if (!publicKey) return false;
      this.#answers.delete(place);
      this.#answered.set(place, now);
      return this.#send(link, Number(channel), { kind: 'myKey', publicKey, writtenAt: now });
    }
    return false;
  }
  #ask(device: string, link: ChannelKeyLink) {
    const now = this.#now();
    this.#askTimes = this.#askTimes.filter(at => now - at < HOUR);
    if (this.#askTimes.length >= MAX_CHANNEL_ASKS_PER_HOUR) return false;
    if (this.#engine.identity(device) !== 'ready') return false;
    for (const want of this.#wants.values()) {
      if (want.device !== device || want.at > now || want.asks >= CHANNEL_ASK_WAITS.length)
        continue;
      want.at = now + CHANNEL_ASK_WAITS[want.asks++];
      const content = { kind: 'keyWanted', node: want.node, writtenAt: now } as const;
      if (!this.#send(link, want.channel, content)) continue;
      this.#askTimes.push(now);
      return true;
    }
    return false;
  }
  #send(link: ChannelKeyLink, channel: number, content: Content) {
    const payload = link.seal(channel, content);
    if (!payload) return false;
    try {
      this.#sent.add(link.send(payload, 'broadcast', channel));
      return true;
    } catch {
      return false; // The radio is busy. It is asked for again later.
    }
  }
}
