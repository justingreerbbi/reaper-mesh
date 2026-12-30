// What goes out encrypted, and what has to be settled first. The mobile app uses this file too.
import { isSignedPublic } from '../../packages/protocol/channel-message.ts';
import type { EncryptionVault } from './encryption.ts';
import { isPublic } from './public-open.ts';

/** Whether this goes to one node and not to a channel. */
export const isDirect = (destination: string | undefined) =>
  (destination ?? 'broadcast') !== 'broadcast';

export class SendRules {
  #vault: EncryptionVault | undefined;
  constructor(vault: EncryptionVault | undefined) {
    this.#vault = vault;
  }
  /**
   * Whether messages here go out encrypted. Public never does. Direct messages always do, with the
   * person's own key and not a channel's (D73).
   */
  encrypts(destination: string, channel: number) {
    return isDirect(destination) || !!this.#vault?.isRequired(channel);
  }
  /**
   * Whether a channel's key has to be scanned or made before anything can be sent. Every channel but
   * Public has one: without it the radio can't even address a packet there (D77, D81).
   */
  needsKey(destination: string, channel: number) {
    return (
      !isDirect(destination) &&
      !isPublic(destination, channel) &&
      !(this.#vault?.unlocked === false && this.#vault.isRequired(channel)) &&
      !this.#vault?.hasKey(channel)
    );
  }
  /** Whether a sent message may go again: never unencrypted if it was encrypted the first time. */
  canSendAgain(message: { destination: string; channel: number; payloadHex?: string }) {
    return (
      !message.payloadHex ||
      isSignedPublic(message.payloadHex) ||
      this.encrypts(message.destination, message.channel)
    );
  }
}
