import * as recovery from './recovery-data.ts';
import { messageChunks } from './messaging.ts';
import type { Message } from '../protocol/messages.ts';
import { isEncryptedPayload } from '../protocol/encrypted-message.ts';
type Query = Omit<Extract<Message, { type: 'inboxQuery' }>, 'link'>;
type Read = Omit<Extract<Message, { type: 'inboxRead' }>, 'link'>;
type Reply = Extract<Message, { type: 'inboxHead' | 'inboxItem' | 'inboxMissing' }>;
type Context = Readonly<{ device: string; boot: string; session: number }>;
export type ReceivedMessage = Readonly<{
  device: string;
  boot: string;
  sequence: number;
  origin: string;
  destination?: string;
  messageId: string;
  channel: number;
  text: string;
  payloadHex?: string;
  /** The device already had it when this app connected, so it is older than it looks. */
  late?: boolean;
}>;
/** After the device stops answering, how long to wait before asking again. */
export const INBOX_RETRY_MS = 5000;
const MAX_SEEN_DEVICES = 16;
/** The newest message read from one device since it started. */
type Seen = Readonly<{ device: string; boot: string; sequence: number }>;
/**
 * Received messages kept, across every conversation. With 160 sent messages of the largest size this
 * still fits the 1 MiB recovery journal.
 */
export const MAX_RECEIVED_HISTORY = 192;
/** Who a message is shown with: one direct contact, or everyone on a channel. */
function threadOf(m: ReceivedMessage) {
  const direct = m.destination !== undefined && m.destination !== 'broadcast';
  return JSON.stringify([m.device, m.channel, direct ? m.origin : '']);
}
/**
 * The message to give up when the history is full: the oldest one of the conversation holding the
 * most, so a busy channel makes room from its own messages and not from a quiet contact's.
 */
function oldestOfBusiest(history: readonly ReceivedMessage[]) {
  const threads = new Map<string, { first: number; count: number }>();
  for (const [index, message] of history.entries()) {
    const key = threadOf(message);
    const thread = threads.get(key);
    if (thread) thread.count++;
    else threads.set(key, { first: index, count: 1 });
  }
  let busiest = { first: 0, count: 0 };
  for (const thread of threads.values()) if (thread.count > busiest.count) busiest = thread;
  return busiest.first;
}
/** Separate inbox sequence; never shares configuration event counters or executes mutations. */
/** The message as text, or undefined if its bytes are not readable text. */
function readableText(bytes: Uint8Array, channel: number) {
  if (isEncryptedPayload(bytes, channel)) return undefined;
  // Any envelope version counts as an envelope, so an unknown one is not shown as text.
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x4d &&
    bytes[2] === 0x45 &&
    bytes[3] < 32
  )
    return undefined;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text)) return undefined;
    messageChunks(text);
    return text;
  } catch {
    return undefined;
  }
}
export class InboxReader {
  #history: ReceivedMessage[] = [];
  get history(): readonly ReceivedMessage[] {
    return [...this.#history];
  }
  /** Local history only; keep stream cursors and partial reads unchanged. */
  forget(device: string, origin: string, messageId: string) {
    const previous = this.#history.length;
    this.#history = this.#history.filter(
      m => m.device !== device || m.origin !== origin || m.messageId !== messageId,
    );
    return this.#history.length !== previous;
  }
  /** Messages the device dropped before this app could read them. */
  gap = false;
  error: string | undefined;
  /** The error is only that the device stopped answering, so it is asked again. */
  #stalled = false;
  #seen: Seen[] = [];
  /** The newest message the device had when this session first asked. */
  #waiting: number | undefined;
  #context: Context | undefined;
  #cursor = 0;
  #latest = 0;
  #request = 0;
  #next = 0;
  #now = 0;
  #pending: { packet: Query | Read; deadline: number; attempts: number } | undefined;
  #partial:
    | {
        sequence: number;
        origin: string;
        destination?: string;
        messageId: string;
        channel: number;
        count: number;
        part: number;
        data: string;
      }
    | undefined;
  restoreHistory(value: unknown) {
    if (this.#history.length || this.#context)
      throw new Error('restore requires a fresh inbox reader');
    const history: ReceivedMessage[] = [];
    for (const raw of recovery.list(value, MAX_RECEIVED_HISTORY)) {
      const item = recovery.object(raw);
      const channel = recovery.u32(item.channel);
      const payloadHex =
        item.payloadHex === undefined ? undefined : recovery.string(item.payloadHex);
      let text = '';
      if (payloadHex) {
        if (!/^(?:[0-9a-f]{2})+$/u.test(payloadHex) || payloadHex.length > 2048)
          throw new Error('invalid saved inbox payload');
      } else {
        text = recovery.string(item.text);
        messageChunks(text);
      }
      const entry: ReceivedMessage = Object.freeze({
        device: recovery.id(item.device),
        boot: recovery.id(item.boot),
        origin: recovery.id(item.origin),
        ...(item.destination === undefined ? {} : { destination: recovery.id(item.destination) }),
        messageId: recovery.id(item.messageId),
        sequence: recovery.u32(item.sequence),
        channel,
        text,
        ...(payloadHex ? { payloadHex } : {}),
        ...(item.late === true ? { late: true } : {}),
      });
      if (
        !entry.sequence ||
        entry.channel === 0xffffffff ||
        history.some(
          previous =>
            previous.device === entry.device &&
            previous.origin === entry.origin &&
            previous.messageId === entry.messageId,
        )
      )
        throw new Error('invalid recovery inbox history');
      history.push(entry);
    }
    this.#history = history;
  }
  exportSeen(): readonly Seen[] {
    return [...this.#seen];
  }
  /** Where reading had got to on each device, so only messages really missed count as a gap. */
  restoreSeen(value: unknown) {
    this.#seen = recovery.list(value, MAX_SEEN_DEVICES).map(raw => {
      const item = recovery.object(raw);
      return {
        device: recovery.id(item.device),
        boot: recovery.id(item.boot),
        sequence: recovery.u32(item.sequence),
      };
    });
  }
  /** The person has been told that messages were missed. */
  clearGap() {
    this.gap = false;
  }
  /**
   * The newest message known to have been read, or undefined for a device this app never read from:
   * what it dropped before then was never this app's to miss.
   */
  #read(context: Context) {
    const seen = this.#seen.find(item => item.device === context.device);
    if (seen) return seen.boot === context.boot ? seen.sequence : 0;
    const saved = this.#history.filter(item => item.device === context.device);
    if (!saved.length) return undefined;
    return saved.reduce(
      (newest, item) => (item.boot === context.boot ? Math.max(newest, item.sequence) : newest),
      0,
    );
  }
  #markRead(context: Context, sequence: number) {
    const read = this.#read(context);
    const seen = this.#seen.find(item => item.device === context.device);
    if (seen?.boot === context.boot && read !== undefined && read >= sequence) return;
    this.#seen = [
      ...this.#seen.filter(item => item !== seen),
      { device: context.device, boot: context.boot, sequence: Math.max(sequence, read ?? 0) },
    ].slice(-MAX_SEEN_DEVICES);
  }
  /** Looks for new messages now rather than at the next poll. */
  wake(now: number) {
    this.#next = now;
  }
  tick(now: number, context?: Context): Query | Read | undefined {
    this.#time(now);
    if (!context) {
      this.#pending = undefined;
      this.#partial = undefined;
      this.#next = now;
      return;
    }
    if (!this.#context || context.session !== this.#context.session) {
      if (
        !this.#context ||
        context.device !== this.#context.device ||
        context.boot !== this.#context.boot
      ) {
        this.#cursor = this.#latest = 0;
        this.gap = false;
      }
      this.#waiting = undefined;
      this.#context = { ...context };
      this.#pending = undefined;
      this.#partial = undefined;
      this.#next = now;
      this.#recovered();
    }
    if (context.device !== this.#context.device || context.boot !== this.#context.boot) return;
    if (this.error && !this.#stalled) return;
    if (this.#pending) {
      if (now < this.#pending.deadline) return;
      if (this.#pending.attempts >= 3) {
        this.error = 'The device is not answering, so new messages may be missing. Trying again.';
        this.#stalled = true;
        this.#pending = undefined;
        this.#next = now + INBOX_RETRY_MS;
        return;
      }
      this.#pending.attempts++;
      this.#pending.deadline = now + 1000;
      return this.#pending.packet;
    }
    if (now < this.#next) return;
    if (this.#request >= 0xffffffff) {
      this.error = 'inbox request sequence exhausted';
      return;
    }
    const request = ++this.#request;
    const packet: Query | Read =
      this.#cursor < this.#latest
        ? {
            type: 'inboxRead',
            boot: context.boot,
            request,
            sequence: this.#cursor + 1,
            part: this.#partial?.part ?? 0,
          }
        : { type: 'inboxQuery', boot: context.boot, request };
    this.#pending = { packet, deadline: now + 1000, attempts: 1 };
    return packet;
  }
  receive(session: number, reply: Reply, now: number) {
    this.#time(now);
    const pending = this.#pending;
    if (
      !pending ||
      !this.#context ||
      session !== this.#context.session ||
      reply.boot !== this.#context.boot ||
      reply.request !== pending.packet.request ||
      (this.error && !this.#stalled)
    )
      return;
    this.#recovered();
    if (reply.type === 'inboxHead') {
      if (
        pending.packet.type !== 'inboxQuery' ||
        reply.latest - reply.oldest + 1 > 32 ||
        (reply.latest === 0 ? reply.oldest !== 0 : reply.oldest < 1 || reply.oldest > reply.latest)
      )
        return;
      if (reply.latest < this.#cursor) {
        this.error = 'device inbox counter moved backwards';
        return;
      }
      const read = this.#read(this.#context);
      if (reply.oldest && this.#cursor + 1 < reply.oldest) {
        if (read !== undefined && read + 1 < reply.oldest) this.gap = true;
        this.#cursor = reply.oldest - 1;
      }
      this.#markRead(this.#context, this.#cursor);
      this.#waiting ??= reply.latest;
      this.#latest = reply.latest;
      this.#pending = undefined;
      this.#next = now + (this.#cursor < this.#latest ? 0 : 2000);
      return;
    }
    if (pending.packet.type !== 'inboxRead' || reply.sequence !== pending.packet.sequence) return;
    if (reply.type === 'inboxMissing') {
      this.#pending = undefined;
      this.#partial = undefined;
      this.#latest = this.#cursor;
      this.#next = now + 500;
      if (reply.sequence > (this.#read(this.#context) ?? 0)) this.gap = true;
      return;
    }
    if (
      reply.part !== pending.packet.part ||
      !reply.count ||
      reply.count > 32 ||
      reply.part >= reply.count ||
      reply.channel === 0xffffffff ||
      (reply.part + 1 < reply.count && reply.data.length !== 64)
    )
      return;
    if (!reply.part)
      this.#partial = {
        sequence: reply.sequence,
        origin: reply.origin,
        ...(reply.destination === undefined ? {} : { destination: reply.destination }),
        messageId: reply.messageId,
        channel: reply.channel,
        count: reply.count,
        part: 0,
        data: '',
      };
    const part = this.#partial;
    if (
      !part ||
      part.sequence !== reply.sequence ||
      part.origin !== reply.origin ||
      part.messageId !== reply.messageId ||
      part.channel !== reply.channel ||
      part.destination !== reply.destination ||
      part.count !== reply.count ||
      part.part !== reply.part
    )
      return;
    if (part.data.length + reply.data.length > 2048) {
      this.error = 'inbox message exceeds limit';
      return;
    }
    part.data += reply.data;
    part.part++;
    if (part.part === part.count) {
      try {
        const bytes = Uint8Array.from(part.data.match(/../g) ?? [], hex => parseInt(hex, 16));
        if (!bytes.length) throw new Error();
        // Firmware carries bytes it does not understand, and so may anyone with the keys. Whatever
        // is not readable text is kept as a payload for the app to label, so one such message can
        // never stop the rest of the inbox from being read.
        const text = readableText(bytes, part.channel);
        const previous = this.#history.find(
          item =>
            item.device === this.#context!.device &&
            item.origin === part.origin &&
            item.messageId === part.messageId,
        );
        const payloadHex =
          text === undefined
            ? Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
            : undefined;
        if (
          previous &&
          (previous.channel !== part.channel ||
            previous.destination !== part.destination ||
            previous.text !== (text ?? '') ||
            previous.payloadHex !== payloadHex)
        ) {
          this.error = 'conflicting inbox identity';
          return;
        }
        if (!previous) {
          if (this.#history.length >= MAX_RECEIVED_HISTORY)
            this.#history.splice(oldestOfBusiest(this.#history), 1);
          this.#history.push(
            Object.freeze({
              device: this.#context.device,
              boot: this.#context.boot,
              sequence: part.sequence,
              origin: part.origin,
              ...(part.destination === undefined ? {} : { destination: part.destination }),
              messageId: part.messageId,
              channel: part.channel,
              text: text ?? '',
              ...(payloadHex ? { payloadHex } : {}),
              ...(part.sequence <= (this.#waiting ?? 0) ? { late: true } : {}),
            }),
          );
        }
      } catch {
        this.error = 'invalid received message';
        return;
      }
      this.#cursor = part.sequence;
      this.#markRead(this.#context, part.sequence);
      this.#partial = undefined;
    }
    this.#pending = undefined;
    this.#next = now + (this.#cursor < this.#latest ? 0 : 2000);
  }
  #recovered() {
    this.#stalled = false;
    this.error = undefined;
  }
  #time(now: number) {
    if (!Number.isSafeInteger(now) || now < this.#now) throw new Error('invalid monotonic clock');
    this.#now = now;
  }
}
