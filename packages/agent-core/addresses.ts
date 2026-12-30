import type { Message } from '../protocol/messages.ts';

/**
 * Giving a radio what it needs to recognize packets that don't say who they are for (D77): one key for
 * each private channel and each person. The radio keeps them in memory only, so a radio that was off
 * or taken has none, and each app hands them over again when it connects. They can't open a message.
 */
export type AddressKeys = Readonly<{
  channels: readonly Readonly<{ channel: number; key: string }>[];
  people: readonly Readonly<{ node: string; key: string }>[];
}>;
type Load = Omit<Extract<Message, { type: 'addressLoad' }>, 'link' | 'boot'>;
type Status = Extract<Message, { type: 'addressStatus' }>;

export const MAX_ADDRESS_CHANNELS = 7;
const TIMEOUT_MS = 2000;
const RETRY_MS = 5000;
const channelName = (channel: number) => `c${channel}`;

export class AddressSync {
  #wanted: AddressKeys | undefined;
  /** What the radio has confirmed in this session, by name. */
  #held = new Map<string, string>();
  #request = 0;
  #pending: { request: number; name: string; key: string; deadline: number } | undefined;
  #waitUntil = 0;
  /** Something here was taken away, or the radio is full, so it starts again from nothing. */
  #clear = false;

  /** A new connection. What the radio still has from before isn't known, so all of it goes again. */
  reset() {
    this.#held.clear();
    this.#pending = undefined;
    this.#request = this.#waitUntil = 0;
    this.#clear = false;
  }
  /** What the radio should have, or undefined while the app's keys are locked. */
  want(keys: AddressKeys | undefined) {
    this.#wanted = keys && {
      channels: keys.channels.slice(0, MAX_ADDRESS_CHANNELS),
      people: keys.people,
    };
  }
  #rows() {
    const { channels, people } = this.#wanted ?? { channels: [], people: [] };
    return [
      ...channels.map(row => ({ name: channelName(row.channel), ...row })),
      ...people.map(row => ({ name: row.node, ...row })),
    ];
  }
  /** Whether everything the app knows is on the radio. */
  get ready() {
    return (
      !this.#clear && !!this.#wanted && this.#rows().every(row => this.#has(row.name, row.key))
    );
  }
  #has(name: string, key: string) {
    return this.#held.get(name) === key;
  }
  /** Whether the radio can send to this channel or person without naming them. */
  holds(destination: string, channel: number) {
    return this.#held.has(channel ? channelName(channel) : destination);
  }
  receive(status: Status, now: number) {
    const pending = this.#pending;
    if (!pending || status.request !== pending.request) return;
    this.#pending = undefined;
    if (status.state === 'ok') {
      if (pending.name) this.#held.set(pending.name, pending.key);
      else {
        this.#held.clear();
        this.#clear = false;
      }
    } else if (status.state === 'full' && !this.#clear) this.#clear = true;
    else this.#waitUntil = now + RETRY_MS;
  }
  /** The next thing to tell the radio, one at a time. */
  tick(now: number): Load | undefined {
    if (this.#pending && now >= this.#pending.deadline) {
      this.#pending = undefined;
      this.#waitUntil = now + RETRY_MS;
    }
    if (this.#pending || !this.#wanted || now < this.#waitUntil) return undefined;
    const rows = this.#rows();
    const names = new Set(rows.map(row => row.name));
    if ([...this.#held.keys()].some(name => !names.has(name))) this.#clear = true;
    const row = this.#clear ? undefined : rows.find(item => !this.#has(item.name, item.key));
    if (!row && !this.#clear) return undefined;
    const request = ++this.#request;
    this.#pending = {
      request,
      name: row?.name ?? '',
      key: row?.key ?? '',
      deadline: now + TIMEOUT_MS,
    };
    if (!row) return { type: 'addressLoad', request, action: 0 };
    return 'channel' in row
      ? { type: 'addressLoad', request, action: 1, channel: row.channel, key: row.key }
      : { type: 'addressLoad', request, action: 2, node: row.node, key: row.key };
  }
}
