/**
 * QR codes for private messages (D73). `RMID1` holds a radio's node ID and public key, for someone
 * else to check. `RMPRIV1` holds the private key itself, only for another device of the same person,
 * so it has a type of its own that nothing else accepts. The mobile app uses this file too.
 */
import { findCode, fromBase64Url, toBase64Url } from './channel-invite.ts';
import { privateNode } from '../../packages/protocol/private-message.ts';

export const CONTACT_PREFIX = 'RMID1.';
export const PRIVATE_KEY_PREFIX = 'RMPRIV1.';
const KEY = /^[0-9a-f]{64}$/u;

export type ContactCode = Readonly<{ node: string; publicKey: string }>;
export type PrivateKeyCode = Readonly<{ node: string; secret: string }>;

function format(prefix: string, node: string, key: string) {
  if (privateNode(node) !== node || !KEY.test(key)) throw new Error('This code is invalid.');
  return prefix + toBase64Url(JSON.stringify({ format: prefix.slice(0, -1), node, key }));
}
function parse(prefix: string, text: string) {
  const value = findCode(text);
  if (!value.startsWith(prefix) || value.length > 512) throw new Error('This code is invalid.');
  let raw: { format?: unknown; node?: unknown; key?: unknown };
  try {
    raw = JSON.parse(fromBase64Url(value.slice(prefix.length)));
  } catch {
    throw new Error('This code is invalid.');
  }
  if (
    raw?.format !== prefix.slice(0, -1) ||
    typeof raw.node !== 'string' ||
    privateNode(raw.node) !== raw.node ||
    typeof raw.key !== 'string' ||
    !KEY.test(raw.key)
  )
    throw new Error('This code is invalid.');
  return { node: raw.node, key: raw.key };
}

export const formatContactCode = (code: ContactCode) =>
  format(CONTACT_PREFIX, code.node, code.publicKey);
export function parseContactCode(text: string): ContactCode {
  const { node, key } = parse(CONTACT_PREFIX, text);
  return { node, publicKey: key };
}
export const formatPrivateKeyCode = (code: PrivateKeyCode) =>
  format(PRIVATE_KEY_PREFIX, code.node, code.secret);
export function parsePrivateKeyCode(text: string): PrivateKeyCode {
  const { node, key } = parse(PRIVATE_KEY_PREFIX, text);
  return { node, secret: key };
}
