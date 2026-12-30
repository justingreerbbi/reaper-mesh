/**
 * Signatures with the key a radio's app already has for private messages (D79). It is XEdDSA
 * (https://signal.org/docs/specifications/xeddsa/, revision 1), which Signal uses for the same
 * purpose: an X25519 key signs as the Ed25519 key it is equal to, and the result is an ordinary Ed25519
 * signature. So the key people already have for someone, checked or not, is the one that proves who
 * wrote a message, and there is no second key to swap, copy or lose.
 */
import { joinBytes } from '../protocol/private-message.ts';
import type { NoisePrimitives } from './noise.ts';

/** Numbers here are 32 little-endian bytes, reduced modulo the order of the Ed25519 base point. */
export interface SigningPrimitives extends NoisePrimitives {
  sha512(data: Uint8Array): Uint8Array;
  /** 64 bytes, reduced. */
  scalarReduce(value: Uint8Array): Uint8Array;
  scalarNegate(value: Uint8Array): Uint8Array;
  /** a * b + c */
  scalarMultiplyAdd(a: Uint8Array, b: Uint8Array, c: Uint8Array): Uint8Array;
  /** The base point times this, as Ed25519 writes a point. */
  scalarBase(value: Uint8Array): Uint8Array;
  /** Strict Ed25519 verification: no small-order or non-canonical keys. Never throws. */
  verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean;
}

const P = 2n ** 255n - 19n;
const mod = (value: bigint) => ((value % P) + P) % P;
function power(base: bigint, exponent: bigint) {
  let result = 1n;
  for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = (b * b) % P)
    if (e & 1n) result = (result * b) % P;
  return result;
}
function toNumber(bytes: Uint8Array) {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
  return value;
}
function toBytes(value: bigint) {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++, value >>= 8n) bytes[i] = Number(value & 255n);
  return bytes;
}
/**
 * The Ed25519 form of an X25519 public key, y = (u - 1) / (u + 1), always with sign bit 0. Only public
 * values pass through here, so it needn't take the same time for each. Undefined for a value that has
 * no such form.
 */
export function signingKey(publicKey: Uint8Array): Uint8Array | undefined {
  if (publicKey.length !== 32) return undefined;
  const u = toNumber(publicKey);
  if (u >= P || u === P - 1n) return undefined;
  return toBytes(mod((u - 1n) * power(u + 1n, P - 2n)));
}

/** XEdDSA's hash1: what makes a signature's nonce, set apart from every other hash. */
const NONCE_LABEL = new Uint8Array(32).fill(0xff);
NONCE_LABEL[0] = 0xfe;

/** Signs with an X25519 private key. `noise` is only for test vectors: leave it out. */
export function sign(
  crypto: SigningPrimitives,
  secret: Uint8Array,
  message: Uint8Array,
  noise = crypto.random(64),
) {
  if (secret.length !== 32 || noise.length !== 64) throw new Error('Invalid signing key');
  const wide = new Uint8Array(64);
  wide.set(secret);
  wide[0] &= 248;
  wide[31] = (wide[31] & 127) | 64;
  let scalar = crypto.scalarReduce(wide);
  const point = crypto.scalarBase(scalar).slice();
  if (point[31] & 0x80) {
    scalar = crypto.scalarNegate(scalar);
    point[31] &= 0x7f;
  }
  const nonce = crypto.scalarReduce(crypto.sha512(joinBytes(NONCE_LABEL, scalar, message, noise)));
  const shown = crypto.scalarBase(nonce);
  const challenge = crypto.scalarReduce(crypto.sha512(joinBytes(shown, point, message)));
  const signature = joinBytes(shown, crypto.scalarMultiplyAdd(challenge, scalar, nonce));
  wide.fill(0);
  nonce.fill(0);
  scalar.fill(0);
  return signature;
}

/** Whether the owner of an X25519 public key signed exactly this. */
export function verifySignature(
  crypto: SigningPrimitives,
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
) {
  const key = signature.length === 64 ? signingKey(publicKey) : undefined;
  return !!key && crypto.verify(key, message, signature);
}
