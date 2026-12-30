// What goes out encrypted, and what has to be settled first. The mobile app uses this file too.
import type { ClearTextGuard } from './clear-text.ts';
import type { EncryptionVault } from './encryption.ts';
import { isPublic, type PublicNotice } from './public-open.ts';

/**
 * Why nothing goes out unencrypted: others are known to encrypt the channel, nobody has said whether
 * they do, or Public used to be encrypted here and the person hasn't been told that it no longer is.
 */
export type ClearTextBlock = 'encrypted' | 'unconfirmed' | 'public';

/** Whether this goes to one node and not to a channel. */
export const isDirect = (destination: string | undefined) =>
  (destination ?? 'broadcast') !== 'broadcast';

export class SendRules {
  #vault: EncryptionVault | undefined;
  #guard: ClearTextGuard;
  #notice: PublicNotice;
  constructor(vault: EncryptionVault | undefined, guard: ClearTextGuard, notice: PublicNotice) {
    this.#vault = vault;
    this.#guard = guard;
    this.#notice = notice;
  }
  /**
   * Whether messages here go out encrypted. Public never does. Direct messages always do, with the
   * person's own key and not a channel's (D73).
   */
  encrypts(destination: string, channel: number) {
    return (
      isDirect(destination) ||
      (!isPublic(destination, channel) && !!this.#vault?.isRequired(channel))
    );
  }
  clearTextBlock(destination: string, channel: number): ClearTextBlock | undefined {
    if (isDirect(destination)) return undefined;
    const hasKey = !!this.#vault?.hasKey(channel);
    const required = !!this.#vault?.isRequired(channel);
    if (isPublic(destination, channel))
      return this.#notice.due(hasKey || required) ? 'public' : undefined;
    if (hasKey) return undefined;
    if (required || this.#guard.blocked(channel, false)) return 'encrypted';
    return this.#guard.unconfirmed(channel, false) ? 'unconfirmed' : undefined;
  }
  /** Whether a sent message may go again: never unencrypted if it was encrypted the first time. */
  canSendAgain(message: { destination: string; channel: number; payloadHex?: string }) {
    return !message.payloadHex || this.encrypts(message.destination, message.channel);
  }
}
