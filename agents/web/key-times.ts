/**
 * When each channel first needed a key here. A channel that needs one refuses unencrypted messages,
 * because anyone could have sent them, but the ones already read before then were fine at the time.
 */
export const KEY_TIMES_KEY = 'reaper-mesh.key-times.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export class KeyTimes {
  #store: Store;
  #writable: () => boolean;
  #since: Map<number, number> | undefined;

  constructor(store: Store, writable: () => boolean = () => true) {
    this.#store = store;
    this.#writable = writable;
    try {
      const saved: unknown = JSON.parse(store.getItem(KEY_TIMES_KEY) ?? 'null');
      if (Array.isArray(saved))
        this.#since = new Map(
          saved.filter(
            row => Array.isArray(row) && Number.isInteger(row[0]) && Number.isSafeInteger(row[1]),
          ),
        );
    } catch {
      // Treated as never saved, so nothing unencrypted is taken on trust.
    }
  }
  /** Call with the channels that need a key before recording new messages. */
  observe(required: Iterable<number>, now = Date.now()) {
    const needed = new Set(required);
    // On first use nothing says when the keys already here were added.
    const first = !this.#since;
    const since = (this.#since ??= new Map());
    let changed = first;
    for (const channel of needed)
      if (!since.has(channel)) {
        since.set(channel, first ? 0 : now);
        changed = true;
      }
    for (const channel of [...since.keys()])
      if (!needed.has(channel)) changed = since.delete(channel);
    if (!changed || !this.#writable()) return;
    try {
      this.#store.setItem(KEY_TIMES_KEY, JSON.stringify([...since]));
    } catch {
      // Still right until the page closes.
    }
  }
  /**
   * Whether an unencrypted message was here before its channel needed a key. `seen` is false for one
   * with no record, and `at` is missing for one that was here before times were kept.
   */
  before(channel: number, seen: boolean, at: number | undefined) {
    const since = this.#since?.get(channel) ?? 0;
    return seen && since > 0 && (at === undefined || at < since);
  }
}
