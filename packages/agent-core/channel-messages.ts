/**
 * Sealing and signing channel messages (D79, D80). It is given keys and keeps none. Each app supplies
 * the cryptography, so the web portal and the mobile app write the same bytes:
 * packages/protocol/fixtures/channel-messages-v4.json pins them.
 */
import {
  CHANNEL_KEY_ID_BYTES,
  CHANNEL_NONCE_BYTES,
  parseChannelEnvelope,
  parseSignedPublic,
  SEALED_MAGIC,
  SIGNED_MAGIC,
  type ChannelEnvelope,
} from '../protocol/channel-message.ts';
import {
  decodeContent,
  encodeContent,
  splitContent,
  type Content,
  type UnknownContent,
} from '../protocol/content.ts';
import { MAX_MESSAGE_BYTES } from '../protocol/encrypted-message.ts';
import { hexToBytes, joinBytes, privateNode } from '../protocol/private-message.ts';
import { openReactionFrame, parseOpenReaction } from '../protocol/reaction.ts';

export interface SealPrimitives {
  random(length: number): Uint8Array;
  /** XChaCha20-Poly1305 with a 24-byte nonce, returning the ciphertext and its tag. */
  longSeal(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, plain: Uint8Array): Uint8Array;
  /** Throws unless the tag is right. */
  longOpen(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, sealed: Uint8Array): Uint8Array;
}
/** Signs as this app's radio, or undefined while it has no key that is ready to use. */
export type Signer = (message: Uint8Array) => Uint8Array | undefined;
/** A signature to be checked against the key known for whoever the message says it is from. */
export type Signed = Readonly<{ message: Uint8Array; signature: Uint8Array }>;
export type ChannelKey = Readonly<{ key: Uint8Array; keyId: string }>;
export type OpenedChannel = Readonly<{
  content: Content | UnknownContent;
  signed?: Signed;
  keyId: string;
  nonce: string;
}>;

const encoder = new TextEncoder();
const SEAL_LABEL = encoder.encode('Reaper Mesh channel message');
const SIGN_LABEL = encoder.encode('Reaper Mesh signed channel message');
const PUBLIC_LABEL = encoder.encode('Reaper Mesh signed public message');

/** The channel and the sender, which the radio's header carries. Both have a fixed length. */
function place(channel: number, sender: string) {
  const node = privateNode(sender);
  if (!node) throw new Error('A channel message needs a radio ID.');
  if (!Number.isInteger(channel) || channel < 0 || channel >= 0xffffffff)
    throw new Error('invalid channel');
  const id = new Uint8Array(4);
  new DataView(id.buffer).setUint32(0, channel, true);
  return joinBytes(id, hexToBytes(node.slice(5)));
}
/**
 * What a signature on an encrypted channel covers. The whole key ID and the nonce are in it, so a
 * member can't take someone's signed message and seal it again on another channel, under another key
 * or as a new message.
 */
const signedBytes = (where: Uint8Array, keyId: string, nonce: Uint8Array, content: Uint8Array) =>
  joinBytes(SIGN_LABEL, where, hexToBytes(keyId), nonce, content);

/** `nonce` is only for test vectors: leave it out so a fresh one is made. */
export function sealChannelMessage(
  crypto: SealPrimitives,
  input: {
    key: ChannelKey;
    channel: number;
    sender: string;
    content: Content;
    sign?: Signer;
    nonce?: Uint8Array;
  },
) {
  const { key, channel, sender } = input;
  const where = place(channel, sender);
  const nonce = input.nonce ?? crypto.random(CHANNEL_NONCE_BYTES);
  if (nonce.length !== CHANNEL_NONCE_BYTES || nonce.every(value => value === nonce[0]))
    throw new Error('No secure random source.');
  const content = encodeContent(input.content, true);
  const signature = input.sign?.(signedBytes(where, key.keyId, nonce, content));
  const plain = signature ? joinBytes(content, signature) : encodeContent(input.content);
  const header = joinBytes(
    SEALED_MAGIC,
    hexToBytes(key.keyId).slice(0, CHANNEL_KEY_ID_BYTES),
    nonce,
  );
  const sealed = crypto.longSeal(key.key, nonce, joinBytes(SEAL_LABEL, header, where), plain);
  const envelope = joinBytes(header, sealed);
  if (envelope.length > MAX_MESSAGE_BYTES) throw new Error('This message is too long.');
  return envelope;
}

/** The keys that a message could be sealed with, by the part of the ID that it carries. */
export const keysFor = <T extends { keyId: string }>(
  envelope: ChannelEnvelope,
  keys: readonly T[],
) => keys.filter(key => key.keyId.startsWith(envelope.keyId));

/** Opens one with a key this app has. The signature is still to be checked. */
export function openChannelMessage(
  crypto: SealPrimitives,
  input: { envelope: Uint8Array; keys: readonly ChannelKey[]; channel: number; sender: string },
): OpenedChannel | 'key-needed' | 'invalid' {
  const envelope = parseChannelEnvelope(input.envelope);
  if (!envelope || !privateNode(input.sender)) return 'invalid';
  const keys = keysFor(envelope, input.keys);
  if (!keys.length) return 'key-needed';
  const where = place(input.channel, input.sender);
  const nonce = hexToBytes(envelope.nonce);
  for (const { key, keyId } of keys) {
    let plain: Uint8Array;
    try {
      const data = joinBytes(SEAL_LABEL, envelope.header, where);
      plain = crypto.longOpen(key, nonce, data, envelope.sealed);
    } catch {
      continue; // Not this key, or changed on the way.
    }
    const parts = splitContent(plain);
    const content = parts && decodeContent(parts.content);
    if (!content) return 'invalid';
    return {
      content,
      keyId,
      nonce: envelope.nonce,
      ...(parts.signature
        ? {
            signed: {
              message: signedBytes(where, keyId, nonce, parts.content),
              signature: parts.signature,
            },
          }
        : {}),
    };
  }
  return 'invalid';
}

/** A message on Public that anyone can read, and that proves who wrote it (D80). */
export function signPublicMessage(sender: string, content: Content, sign: Signer) {
  const bytes = encodeContent(content, true);
  const signature = sign(joinBytes(PUBLIC_LABEL, place(0, sender), bytes));
  if (!signature) throw new Error('This radio has no key to sign with yet.');
  const message = joinBytes(SIGNED_MAGIC, bytes, signature);
  if (message.length > MAX_MESSAGE_BYTES) throw new Error('This message is too long.');
  return message;
}
/** A reaction for Public (D84), signed if there is something to sign it with. */
export const publicReaction = (
  sender: string,
  content: Extract<Content, { kind: 'reaction' }>,
  sign?: Signer,
) => (sign ? signPublicMessage(sender, content, sign) : openReactionFrame(encodeContent(content)));
/** Reads a signed message on Public, or an open reaction there, which has no signature. */
export function readPublicMessage(
  bytes: Uint8Array,
  sender: string,
): { content: Content | UnknownContent; signed?: Signed } | undefined {
  const open = parseOpenReaction(bytes);
  if (open) {
    const content = splitContent(open) && decodeContent(open);
    return content?.kind === 'reaction' && privateNode(sender) ? { content } : undefined;
  }
  const body = parseSignedPublic(bytes);
  const parts = body && splitContent(body);
  const content = parts && decodeContent(parts.content);
  if (!content || !parts.signature || !privateNode(sender)) return undefined;
  return {
    content,
    signed: {
      message: joinBytes(PUBLIC_LABEL, place(0, sender), parts.content),
      signature: parts.signature,
    },
  };
}

/** The key's ID on a channel message, for saying which key is missing. */
export const shortKeyId = (keyId: string) => keyId.slice(0, 2 * CHANNEL_KEY_ID_BYTES);
