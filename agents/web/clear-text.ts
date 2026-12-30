/**
 * Which channels must not be sent to in the clear because other people encrypt them and this
 * browser has no key. It is remembered rather than worked out from the messages on hand, since
 * those roll off and can be deleted. Someone can still choose to send unencrypted, which is also
 * the way out if a stranger sends one encrypted-looking message to an open channel.
 */
export const CLEAR_TEXT_KEY = 'reaper-mesh.clear-text.v1';
const LIMIT = 1024;
type Mark = 'encrypted' | 'allowed';

export class ClearTextGuard {
  #store: Pick<Storage, 'getItem' | 'setItem'>;
  #writable: () => boolean;
  #marks = new Map<number, Mark>();

  constructor(store: Pick<Storage, 'getItem' | 'setItem'>, writable: () => boolean = () => true) {
    this.#store = store;
    this.#writable = writable;
    try {
      const saved: unknown = JSON.parse(store.getItem(CLEAR_TEXT_KEY) ?? '[]');
      if (!Array.isArray(saved)) return;
      for (const row of saved.slice(-LIMIT))
        if (
          Array.isArray(row) &&
          Number.isInteger(row[0]) &&
          (row[1] === 'encrypted' || row[1] === 'allowed')
        )
          this.#marks.set(row[0], row[1]);
    } catch {
      // Messages still on hand mark their channels again.
    }
  }
  /** Encrypted traffic was seen here. An earlier choice to send unencrypted still stands. */
  sawEncrypted(channel: number) {
    if (!this.#marks.has(channel)) this.#set(channel, 'encrypted');
  }
  /** This browser had the key and gave it up, so the channel is known to be encrypted. */
  keyRemoved(channel: number) {
    this.#set(channel, 'encrypted');
  }
  /** The person chose to send here without encryption. */
  allow(channel: number) {
    this.#set(channel, 'allowed');
  }
  /** Back to knowing nothing, for a key being added or Public being reset. */
  clear(channel: number) {
    if (this.#marks.has(channel)) this.#set(channel, undefined);
  }
  /** Whether other people are known to encrypt this channel, even if sending in the clear is allowed. */
  encryptedByOthers(channel: number) {
    return this.#marks.has(channel);
  }
  blocked(channel: number, hasKey: boolean) {
    return !hasKey && this.#marks.get(channel) === 'encrypted';
  }
  #set(channel: number, mark: Mark | undefined) {
    if (mark && this.#marks.get(channel) === mark) return;
    this.#marks.delete(channel);
    if (mark) this.#marks.set(channel, mark);
    while (this.#marks.size > LIMIT) this.#marks.delete(this.#marks.keys().next().value!);
    if (!this.#writable()) return;
    try {
      this.#store.setItem(CLEAR_TEXT_KEY, JSON.stringify([...this.#marks]));
    } catch {
      // Still enforced until the page closes, and marked again by the next encrypted message.
    }
  }
}
