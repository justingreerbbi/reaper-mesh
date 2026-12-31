import { bytesToHex, hexToBytes, privateNode } from '../protocol/private-message.ts';
import type { Hmac } from './rotation.ts';

/**
 * Which radios a private message went through (D86). They sign its acknowledgment with 3 bytes made
 * from their own ID and a key that belongs to that one message. So nothing on the air names a radio:
 * the app tries the ones it knows and sees which of them fit.
 */
export type RoutePath = Readonly<{
  /** The key to the names, as hex. */
  pathKey: string;
  /** Three bytes for each radio, as hex, in order from this radio. Absent when it went straight there. */
  path?: string;
}>;
const NAME_DIGITS = 6;

/** What a radio signs as, or undefined for an ID that no radio can have. */
export function pathName(hmac: Hmac, pathKey: string, node: string) {
  const id = privateNode(node);
  if (!id) return undefined;
  const bytes = hexToBytes(id.slice(-16)).reverse();
  const name = bytesToHex(hmac(hexToBytes(pathKey), bytes)).slice(0, NAME_DIGITS);
  return name === '000000' ? '010000' : name;
}
/** The radios in order, with undefined for one that isn't among `known`. */
export function pathNodes(hmac: Hmac, route: RoutePath, known: readonly string[]) {
  const names = route.path?.match(/.{6}/g) ?? [];
  if (!names.length) return [];
  const by = new Map<string, string>();
  for (const node of known) {
    const name = pathName(hmac, route.pathKey, node);
    if (name && !by.has(name)) by.set(name, node);
  }
  return names.map(name => by.get(name));
}
