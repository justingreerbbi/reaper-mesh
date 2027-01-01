/**
 * What is inside a sealed message (D79): a type, when it was written, and its body. It starts every
 * encrypted channel message and private direct message, so an app can tell a map item from words, show
 * when something was really written, and say so when a newer app sent something it can't read.
 *
 *   type 1 (top bit: a signature follows the body) | written 4, seconds since 1970, little-endian | body
 *
 *   1  words        UTF-8
 *   2  map item     the JSON of an RMAP1 message
 *   3  position     the 15 bytes of an RLOC1 message (D76)
 *   4  key wanted   node ID 8: "whoever this is, show your public key" (channels only)
 *   5  my key       public key 32, signed by it (channels only)
 *   6  reaction     message reference 8 | which one, 0 to take it back (D84, see reaction.ts)
 *
 * Inside an app, a map item and a position keep the text forms that the rest of the code reads, and
 * this is where they are changed.
 */
import { MAP_PREFIX } from './map-item.ts';
import { LOCATION_PREFIX, locationBytes, locationText } from './private-location.ts';
import { bytesToHex, hexToBytes, joinBytes, privateNode } from './private-message.ts';

export const CONTENT_HEADER_BYTES = 5;
export const SIGNATURE_BYTES = 64;
/** How a reaction names its message, and what it says about it. */
export const MESSAGE_REFERENCE_BYTES = 8;
export const REACTION_BYTES = MESSAGE_REFERENCE_BYTES + 1;
const SIGNED = 0x80;
const TYPES = { words: 1, map: 2, position: 3, keyWanted: 4, myKey: 5, reaction: 6 } as const;

/** `text` is as the app reads it, `writtenAt` in milliseconds. */
export type Content = Readonly<
  | { kind: 'text'; text: string; writtenAt: number }
  | { kind: 'keyWanted'; node: string; writtenAt: number }
  | { kind: 'myKey'; publicKey: string; writtenAt: number }
  | { kind: 'reaction'; to: string; reaction: number; writtenAt: number }
>;
/** From a newer app: well formed, and nothing this one knows how to read. */
export type UnknownContent = Readonly<{ kind: 'unknown'; writtenAt: number }>;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Whether text can be a message: something in it, no control characters, and exact in UTF-8. */
export function validText(text: string) {
  return (
    !!text &&
    !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text) &&
    decoder.decode(encoder.encode(text)) === text
  );
}

function bodyOf(content: Content): [number, Uint8Array] {
  if (content.kind === 'keyWanted') {
    const node = privateNode(content.node);
    if (!node) throw new Error('Invalid radio ID');
    return [TYPES.keyWanted, hexToBytes(node.slice(5))];
  }
  if (content.kind === 'myKey') {
    const key = hexToBytes(content.publicKey);
    if (key.length !== 32) throw new Error('Invalid public key');
    return [TYPES.myKey, key];
  }
  if (content.kind === 'reaction') {
    const to = hexToBytes(content.to);
    if (to.length !== MESSAGE_REFERENCE_BYTES) throw new Error('Invalid message reference');
    if (!Number.isInteger(content.reaction) || content.reaction < 0 || content.reaction > 255)
      throw new Error('Invalid reaction');
    return [TYPES.reaction, joinBytes(to, new Uint8Array([content.reaction]))];
  }
  const { text } = content;
  if (!validText(text)) throw new Error('A message needs some text.');
  if (text.startsWith(MAP_PREFIX) && text.length > MAP_PREFIX.length)
    return [TYPES.map, encoder.encode(text.slice(MAP_PREFIX.length))];
  const position = text.startsWith(LOCATION_PREFIX) ? locationBytes(text) : undefined;
  if (position) return [TYPES.position, position];
  if (text.startsWith(MAP_PREFIX) || text.startsWith(LOCATION_PREFIX))
    throw new Error("A message can't start like that.");
  return [TYPES.words, encoder.encode(text)];
}

export function encodeContent(content: Content, signed = false) {
  const [type, body] = bodyOf(content);
  const header = new Uint8Array(CONTENT_HEADER_BYTES);
  const seconds = Math.floor(content.writtenAt / 1000);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 0xffffffff)
    throw new Error("This device's clock is wrong, so the message can't be dated.");
  header[0] = type | (signed ? SIGNED : 0);
  new DataView(header.buffer).setUint32(1, seconds, true);
  return joinBytes(header, body);
}

/** Bytes a text takes inside a sealed message. */
export const contentBytes = (text: string) =>
  text ? encodeContent({ kind: 'text', text, writtenAt: 0 }).length : CONTENT_HEADER_BYTES;

/** Splits the signature off, without checking it. Undefined if there isn't room for what it says. */
export function splitContent(
  plain: Uint8Array,
): { content: Uint8Array; signature?: Uint8Array } | undefined {
  if (plain.length < CONTENT_HEADER_BYTES) return undefined;
  if (!(plain[0] & SIGNED)) return { content: plain.slice() };
  const end = plain.length - SIGNATURE_BYTES;
  if (end < CONTENT_HEADER_BYTES) return undefined;
  return { content: plain.slice(0, end), signature: plain.slice(end) };
}

/** Reads what `encodeContent` wrote. Undefined for anything malformed. */
export function decodeContent(bytes: Uint8Array): Content | UnknownContent | undefined {
  if (bytes.length < CONTENT_HEADER_BYTES) return undefined;
  const type = bytes[0] & ~SIGNED;
  const writtenAt =
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, true) * 1000;
  const body = bytes.slice(CONTENT_HEADER_BYTES);
  const words = (prefix = '') => {
    try {
      const text = prefix + decoder.decode(body);
      return body.length && validText(text)
        ? ({ kind: 'text', text, writtenAt } as const)
        : undefined;
    } catch {
      return undefined;
    }
  };
  switch (type) {
    case 0:
      return undefined;
    case TYPES.words: {
      const read = words();
      // A map item or a position has a type of its own, so words that look like one aren't.
      return read && (read.text.startsWith(MAP_PREFIX) || read.text.startsWith(LOCATION_PREFIX))
        ? undefined
        : read;
    }
    case TYPES.map:
      return words(MAP_PREFIX);
    case TYPES.position: {
      const text = locationText(body);
      return text ? { kind: 'text', text, writtenAt } : undefined;
    }
    case TYPES.keyWanted: {
      const node = body.length === 8 ? privateNode(`node-${bytesToHex(body)}`) : undefined;
      return node ? { kind: 'keyWanted', node, writtenAt } : undefined;
    }
    case TYPES.myKey:
      return body.length === 32
        ? { kind: 'myKey', publicKey: bytesToHex(body), writtenAt }
        : undefined;
    case TYPES.reaction:
      return body.length === REACTION_BYTES
        ? {
            kind: 'reaction',
            to: bytesToHex(body.subarray(0, MESSAGE_REFERENCE_BYTES)),
            reaction: body[MESSAGE_REFERENCE_BYTES],
            writtenAt,
          }
        : undefined;
    default:
      return { kind: 'unknown', writtenAt };
  }
}

/** How far a message's own time may be from when it arrived before an app points it out. */
export const WRITTEN_EARLIER_MS = 10 * 60_000;
/**
 * When a message was written, if that is worth showing next to when it arrived: it waited somewhere,
 * was recorded and sent again, or one of the two clocks is wrong.
 */
export function writtenNote(writtenAt: number | undefined, arrivedAt: number | undefined) {
  if (writtenAt === undefined || arrivedAt === undefined) return undefined;
  const early = arrivedAt - writtenAt;
  if (early > WRITTEN_EARLIER_MS) return 'earlier' as const;
  return early < -WRITTEN_EARLIER_MS ? ('later' as const) : undefined;
}
