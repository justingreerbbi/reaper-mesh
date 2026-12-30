/**
 * Public is open for everyone and is never encrypted (D72). Earlier versions could give it a key.
 * That key is kept for reading older messages, and nothing is sent with it. Direct messages, which
 * travel on Public's channel, have keys of their own (D73). The mobile app uses this file too.
 */
export const PUBLIC_OPEN_KEY = 'reaper-mesh.public-open.v1';
export const PUBLIC_CODE_REASON =
  "This code is a key for Public, which is open to everyone and can't be encrypted. For a private group, make a new channel.";

/** Whether this is Public itself, not a direct message sent over it. */
export const isPublic = (destination: string | undefined, channel: number) =>
  channel === 0 && (destination ?? 'broadcast') === 'broadcast';

/** Remembers that someone who had a key for Public was told that it is open now. */
export class PublicNotice {
  #store: Pick<Storage, 'getItem' | 'setItem'>;
  #seen = false;

  constructor(store: Pick<Storage, 'getItem' | 'setItem'>) {
    this.#store = store;
    try {
      this.#seen = store.getItem(PUBLIC_OPEN_KEY) === 'seen';
    } catch {
      // Asked again, which is the safe way round.
    }
  }
  /** Whether nothing may go out on Public until the person has been told. */
  due(hadKey: boolean) {
    return hadKey && !this.#seen;
  }
  acknowledge() {
    this.#seen = true;
    try {
      this.#store.setItem(PUBLIC_OPEN_KEY, 'seen');
    } catch {
      // Holds until the page closes, then it is asked again.
    }
  }
}
