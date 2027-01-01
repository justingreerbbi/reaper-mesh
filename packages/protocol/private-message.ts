/**
 * Framing for private direct messages and the traffic that supports them (D73). Devices carry these
 * bytes without reading them. The cryptography is in agent-core/noise.ts, over a library each app
 * supplies.
 *
 *   magic "RME" + version 3 | kind | fields by kind
 *   message, receipt:  sender key ID 4 | recipient key ID 4 | Noise K message (ephemeral 32, ciphertext, tag 16)
 *                      a message's sealed part is the content of content.ts (D79)
 *   key request, key answer:  public key 32
 *   unreadable:  recipient key ID 4 | message reference 8
 */
export const PRIVATE_MAGIC = new Uint8Array([0x52, 0x4d, 0x45, 0x03]);
export const PRIVATE_KINDS = Object.freeze({
  /** Bare text, from before messages said when they were written. Only read, for saved history. */
  textMessage: 1,
  receipt: 2,
  keyRequest: 3,
  keyAnswer: 4,
  unreadable: 5,
  message: 6,
} as const);
export type PrivateKind = keyof typeof PRIVATE_KINDS;
export const KEY_BYTES = 32;
export const KEY_ID_BYTES = 4;
/** The start of a message's ephemeral key, which receipts and hints name it by. */
export const REFERENCE_BYTES = 8;
export const SEALED_HEADER_BYTES = PRIVATE_MAGIC.length + 1 + 2 * KEY_ID_BYTES;
const NOISE_BYTES = KEY_BYTES + 16;
const MAX_PAYLOAD_BYTES = 1024;
export const PRIVATE_OVERHEAD_BYTES = SEALED_HEADER_BYTES + NOISE_BYTES;
/** The type and time that start a message's content. */
const CONTENT_BYTES = 5;
export const MAX_PRIVATE_TEXT_BYTES = MAX_PAYLOAD_BYTES - PRIVATE_OVERHEAD_BYTES - CONTENT_BYTES;
export const MAX_RECEIPT_REFERENCES = 16;

type SealedFields = {
  senderKeyId: string;
  recipientKeyId: string;
  reference: string;
  /** The whole ephemeral key, which no two messages share. */
  ephemeral: string;
  header: Uint8Array;
  noise: Uint8Array;
};
export type PrivateFrame =
  | Readonly<{ kind: 'message'; bare?: true } & SealedFields>
  | Readonly<{ kind: 'receipt' } & SealedFields>
  | Readonly<{ kind: 'keyRequest'; publicKey: string }>
  | Readonly<{ kind: 'keyAnswer'; publicKey: string }>
  | Readonly<{ kind: 'unreadable'; recipientKeyId: string; reference: string }>;

export const bytesToHex = (bytes: Uint8Array) =>
  Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
export function hexToBytes(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/u.test(value)) throw new Error('Malformed hexadecimal data');
  return Uint8Array.from(value.match(/../g)!, byte => Number.parseInt(byte, 16));
}
export function joinBytes(...parts: readonly Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

const KIND_NAMES = new Map(
  Object.entries(PRIVATE_KINDS).map(([name, value]) => [value as number, name as PrivateKind]),
);

/** Whether bytes claim to be this format, well formed or not. */
export const hasPrivateMagic = (bytes: Uint8Array) =>
  PRIVATE_MAGIC.every((value, index) => bytes[index] === value);

/** Reads a frame, or undefined for anything but an exact, whole one. */
export function parsePrivateFrame(bytes: Uint8Array): PrivateFrame | undefined {
  if (bytes.length > MAX_PAYLOAD_BYTES || !hasPrivateMagic(bytes)) return;
  const kind = KIND_NAMES.get(bytes[4]);
  const at = 5;
  if (kind === 'keyRequest' || kind === 'keyAnswer') {
    if (bytes.length !== at + KEY_BYTES) return;
    return { kind, publicKey: bytesToHex(bytes.subarray(at)) };
  }
  if (kind === 'unreadable') {
    if (bytes.length !== at + KEY_ID_BYTES + REFERENCE_BYTES) return;
    return {
      kind,
      recipientKeyId: bytesToHex(bytes.subarray(at, at + KEY_ID_BYTES)),
      reference: bytesToHex(bytes.subarray(at + KEY_ID_BYTES)),
    };
  }
  const sealed = kind === 'textMessage' ? 'message' : kind;
  if (sealed !== 'message' && sealed !== 'receipt') return;
  const body = bytes.length - PRIVATE_OVERHEAD_BYTES;
  if (body < 1) return;
  if (
    kind === 'receipt' &&
    (body % REFERENCE_BYTES || body > MAX_RECEIPT_REFERENCES * REFERENCE_BYTES)
  )
    return;
  const ephemeral = bytesToHex(
    bytes.subarray(SEALED_HEADER_BYTES, SEALED_HEADER_BYTES + KEY_BYTES),
  );
  return {
    kind: sealed,
    ...(kind === 'textMessage' ? { bare: true as const } : {}),
    senderKeyId: bytesToHex(bytes.subarray(at, at + KEY_ID_BYTES)),
    recipientKeyId: bytesToHex(bytes.subarray(at + KEY_ID_BYTES, SEALED_HEADER_BYTES)),
    reference: ephemeral.slice(0, 2 * REFERENCE_BYTES),
    ephemeral,
    header: bytes.slice(0, SEALED_HEADER_BYTES),
    noise: bytes.slice(SEALED_HEADER_BYTES),
  };
}

export const isPrivateFrame = (bytes: Uint8Array) => !!parsePrivateFrame(bytes);

/** Receipts, key traffic and hints: never shown, counted or notified about as messages. */
export function isPrivateControl(payloadHex: string | undefined) {
  if (!payloadHex?.startsWith('524d4503')) return false;
  const frame = parsePrivateFrame(hexToBytes(payloadHex));
  return !!frame && frame.kind !== 'message';
}
export const isPrivateMessage = (payloadHex: string | undefined) =>
  !!payloadHex?.startsWith('524d4503') &&
  parsePrivateFrame(hexToBytes(payloadHex))?.kind === 'message';

export function sealedHeader(
  kind: 'message' | 'receipt',
  senderKeyId: string,
  recipientKeyId: string,
) {
  const ids = hexToBytes(senderKeyId + recipientKeyId);
  if (ids.length !== 2 * KEY_ID_BYTES) throw new Error('Invalid key ID');
  return joinBytes(PRIVATE_MAGIC, new Uint8Array([PRIVATE_KINDS[kind]]), ids);
}
export function keyFrame(kind: 'keyRequest' | 'keyAnswer', publicKey: string) {
  const key = hexToBytes(publicKey);
  if (key.length !== KEY_BYTES) throw new Error('Invalid public key');
  return joinBytes(PRIVATE_MAGIC, new Uint8Array([PRIVATE_KINDS[kind]]), key);
}
export function unreadableFrame(recipientKeyId: string, reference: string) {
  const fields = hexToBytes(recipientKeyId + reference);
  if (fields.length !== KEY_ID_BYTES + REFERENCE_BYTES) throw new Error('Invalid reference');
  return joinBytes(PRIVATE_MAGIC, new Uint8Array([PRIVATE_KINDS.unreadable]), fields);
}

/** The one form of a node ID, or undefined if it isn't one. Older firmware called some `heltec-`. */
export function privateNode(id: string | undefined) {
  const node = id && /^heltec-[0-9a-f]{12}$/u.test(id) ? `node-0000${id.slice(7)}` : id;
  return node && /^node-[0-9a-f]{16}$/u.test(node) ? node : undefined;
}

/**
 * Whether a message to one node isn't private, so anyone could have read or written it. Apps never show
 * one, whoever it says it is from (D73). A note to the device itself doesn't go on the air.
 */
export function isOpenDirect(from: string, to: string | undefined, payloadHex: string | undefined) {
  if (!to || to === 'broadcast' || isPrivateMessage(payloadHex)) return false;
  return (privateNode(from) ?? from) !== (privateNode(to) ?? to);
}

const LABEL = new TextEncoder().encode('Reaper Mesh direct message');
/**
 * What both ends must agree on before a message opens: the format, the kind and key IDs in its
 * header, its channel, and who sent it to whom. Every part has a fixed length, so none can stand in
 * for another.
 */
export function privatePrologue(
  header: Uint8Array,
  channel: number,
  sender: string,
  recipient: string,
) {
  const from = privateNode(sender),
    to = privateNode(recipient);
  if (!from || !to) throw new Error('A private message needs two radio IDs.');
  if (!Number.isInteger(channel) || channel < 0 || channel >= 0xffffffff)
    throw new Error('invalid channel');
  if (header.length !== SEALED_HEADER_BYTES) throw new Error('Invalid private message header');
  const place = new Uint8Array(4);
  new DataView(place.buffer).setUint32(0, channel, true);
  return joinBytes(LABEL, header, place, hexToBytes(from.slice(5)), hexToBytes(to.slice(5)));
}
