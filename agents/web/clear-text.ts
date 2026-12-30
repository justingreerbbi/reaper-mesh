/**
 * Which channels must not be sent to in the clear without the person saying so. That is one other
 * people encrypt and this app has no key for, and also any channel but Public that this app was never
 * told is open: its key may have been erased here, or it may have been added from another phone.
 * It is remembered rather than worked out from the messages on hand, since those roll off and can be
 * deleted. Someone can still choose to send unencrypted, which is also the way out if a stranger sends
 * one encrypted-looking message to an open channel. The mobile app uses this file too.
 */
export const CLEAR_TEXT_KEY = 'reaper-mesh.clear-text.v1';
const LIMIT = 1024;
/** 'open' is a channel the person knows isn't encrypted, until encrypted traffic says otherwise. */
type Mark = 'encrypted' | 'allowed' | 'open';
const MARKS: readonly unknown[] = ['encrypted', 'allowed', 'open'];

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
        if (Array.isArray(row) && Number.isInteger(row[0]) && MARKS.includes(row[1]))
          this.#marks.set(row[0], row[1] as Mark);
    } catch {
      // Messages still on hand mark their channels again.
    }
  }
  /** Encrypted traffic was seen here. An earlier choice to send unencrypted still stands. */
  sawEncrypted(channel: number) {
    if (this.#marks.get(channel) !== 'allowed') this.#set(channel, 'encrypted');
  }
  /** This browser had the key and gave it up, so the channel is known to be encrypted. */
  keyRemoved(channel: number) {
    this.#set(channel, 'encrypted');
  }
  /** The person chose to send here without encryption, or made or joined the channel that way. */
  allow(channel: number) {
    this.#set(channel, this.encryptedByOthers(channel) ? 'allowed' : 'open');
  }
  /** Back to knowing nothing, for a key being added or Public being reset. */
  clear(channel: number) {
    if (this.#marks.has(channel)) this.#set(channel, undefined);
  }
  /** Whether other people are known to encrypt this channel, even if sending in the clear is allowed. */
  encryptedByOthers(channel: number) {
    const mark = this.#marks.get(channel);
    return mark === 'encrypted' || mark === 'allowed';
  }
  /** Whether nobody has said yet that this channel is open. Public always is, unless it has a key. */
  unconfirmed(channel: number, hasKey: boolean) {
    return channel !== 0 && !hasKey && !this.#marks.has(channel);
  }
  /** Whether other people encrypt it and the person hasn't chosen to send unencrypted anyway. */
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
