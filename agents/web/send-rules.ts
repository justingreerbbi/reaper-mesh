// What goes out encrypted, and what has to be settled first. The mobile app uses this file too.
import type { ClearTextGuard } from './clear-text.ts';
import type { EncryptionVault } from './encryption.ts';
import { isPublic } from './public-open.ts';

/**
 * Why nothing goes out unencrypted: others are known to encrypt the channel, or nobody has said
 * whether they do.
 */
export type ClearTextBlock = 'encrypted' | 'unconfirmed';

/** Whether this goes to one node and not to a channel. */
export const isDirect = (destination: string | undefined) =>
  (destination ?? 'broadcast') !== 'broadcast';

export class SendRules {
  #vault: EncryptionVault | undefined;
  #guard: ClearTextGuard;
  constructor(vault: EncryptionVault | undefined, guard: ClearTextGuard) {
    this.#vault = vault;
    this.#guard = guard;
  }
  /**
   * Whether messages here go out encrypted. Public never does. Direct messages always do, with the
   * person's own key and not a channel's (D73).
   */
  encrypts(destination: string, channel: number) {
    return isDirect(destination) || !!this.#vault?.isRequired(channel);
  }
  clearTextBlock(destination: string, channel: number): ClearTextBlock | undefined {
    if (isDirect(destination) || isPublic(destination, channel)) return undefined;
    if (this.#vault?.hasKey(channel)) return undefined;
    if (this.#vault?.isRequired(channel) || this.#guard.blocked(channel, false)) return 'encrypted';
    return this.#guard.unconfirmed(channel, false) ? 'unconfirmed' : undefined;
  }
  /** Whether a sent message may go again: never unencrypted if it was encrypted the first time. */
  canSendAgain(message: { destination: string; channel: number; payloadHex?: string }) {
    return !message.payloadHex || this.encrypts(message.destination, message.channel);
  }
}
