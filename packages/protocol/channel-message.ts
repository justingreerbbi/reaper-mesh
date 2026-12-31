/**
 * Framing for encrypted channel messages (D79), and for signed messages on Public (D80). The
 * cryptography is in agent-core/channel-messages.ts, over a library each app supplies.
 *
 *   sealed:  magic "RME" + version 4 | key ID 4 | nonce 24 | ciphertext | tag 16
 *   signed:  magic "RME" + version 5 | content | signature 64
 *
 * A reaction on Public has a format of its own when it isn't signed: see reaction.ts.
 *
 * The channel, the sender and the message's identity aren't in it. The radio's own hidden header
 * carries the first two (D77), the seal covers them, and the nonce is the identity.
 */
import { CONTENT_HEADER_BYTES, SIGNATURE_BYTES } from './content.ts';
import { MAX_MESSAGE_BYTES } from './encrypted-message.ts';
import { bytesToHex } from './private-message.ts';

export const SEALED_MAGIC = new Uint8Array([0x52, 0x4d, 0x45, 0x04]);
export const SIGNED_MAGIC = new Uint8Array([0x52, 0x4d, 0x45, 0x05]);
export const CHANNEL_KEY_ID_BYTES = 4;
export const CHANNEL_NONCE_BYTES = 24;
export const CHANNEL_HEADER_BYTES =
  SEALED_MAGIC.length + CHANNEL_KEY_ID_BYTES + CHANNEL_NONCE_BYTES;
export const CHANNEL_TAG_BYTES = 16;
/** Everything around a signed message's text on an encrypted channel. */
export const CHANNEL_OVERHEAD_BYTES =
  CHANNEL_HEADER_BYTES + CONTENT_HEADER_BYTES + SIGNATURE_BYTES + CHANNEL_TAG_BYTES;
export const MAX_CHANNEL_TEXT_BYTES = MAX_MESSAGE_BYTES - CHANNEL_OVERHEAD_BYTES;
/** Everything around the text of a signed message on Public. */
export const SIGNED_OVERHEAD_BYTES = SIGNED_MAGIC.length + CONTENT_HEADER_BYTES + SIGNATURE_BYTES;
export const MAX_SIGNED_TEXT_BYTES = MAX_MESSAGE_BYTES - SIGNED_OVERHEAD_BYTES;

export type ChannelEnvelope = Readonly<{
  /** The start of the channel key's ID. */
  keyId: string;
  /** Also the message's own identity: no two share one. */
  nonce: string;
  header: Uint8Array;
  sealed: Uint8Array;
}>;
const starts = (bytes: Uint8Array, magic: Uint8Array) =>
  magic.every((value, index) => bytes[index] === value);

export function parseChannelEnvelope(bytes: Uint8Array): ChannelEnvelope | undefined {
  if (
    bytes.length < CHANNEL_HEADER_BYTES + CONTENT_HEADER_BYTES + CHANNEL_TAG_BYTES ||
    bytes.length > MAX_MESSAGE_BYTES ||
    !starts(bytes, SEALED_MAGIC)
  )
    return undefined;
  const nonceAt = SEALED_MAGIC.length + CHANNEL_KEY_ID_BYTES;
  return {
    keyId: bytesToHex(bytes.subarray(SEALED_MAGIC.length, nonceAt)),
    nonce: bytesToHex(bytes.subarray(nonceAt, CHANNEL_HEADER_BYTES)),
    header: bytes.slice(0, CHANNEL_HEADER_BYTES),
    sealed: bytes.slice(CHANNEL_HEADER_BYTES),
  };
}
/** The content and signature of a signed message on Public, not checked. */
export function parseSignedPublic(bytes: Uint8Array) {
  if (
    bytes.length < SIGNED_OVERHEAD_BYTES ||
    bytes.length > MAX_MESSAGE_BYTES ||
    !starts(bytes, SIGNED_MAGIC)
  )
    return undefined;
  return bytes.slice(SIGNED_MAGIC.length);
}
export const isSignedPublic = (payloadHex: string | undefined) =>
  !!payloadHex?.startsWith('524d4505');
