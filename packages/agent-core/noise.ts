/**
 * The Noise Protocol Framework's one-way pattern K (https://noiseprotocol.org/noise.html, revision 34),
 * as Noise_K_25519_ChaChaPoly_BLAKE2b:
 *
 *   -> s
 *   <- s
 *   ...
 *   -> e, es, ss
 *
 * Only the first handshake message is used, so each message has its own ephemeral key and stands
 * alone. X25519, BLAKE2b and ChaCha20-Poly1305 come from the library each app supplies. The steps
 * here follow the names in the specification and are checked against published test vectors.
 */
import { joinBytes } from '../protocol/private-message.ts';

export interface NoisePrimitives {
  /** Secure random bytes. Throws if there is no secure source. */
  random(length: number): Uint8Array;
  publicKey(secret: Uint8Array): Uint8Array;
  /** X25519. Throws for a public key that gives an all-zero result. */
  sharedKey(secret: Uint8Array, publicKey: Uint8Array): Uint8Array;
  /** BLAKE2b with a 64-byte output. */
  hash(data: Uint8Array): Uint8Array;
  /** ChaCha20-Poly1305 (RFC 8439), returning the ciphertext and its tag. */
  seal(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, plain: Uint8Array): Uint8Array;
  /** Throws unless the tag is right. */
  open(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, sealed: Uint8Array): Uint8Array;
}

export const NOISE_NAME = 'Noise_K_25519_ChaChaPoly_BLAKE2b';
const DH_BYTES = 32;
const HASH_BYTES = 64;
const BLOCK_BYTES = 128;
const TAG_BYTES = 16;
/** Each key here encrypts once, so its counter never leaves zero. */
const FIRST_NONCE = new Uint8Array(12);

/** HMAC (RFC 2104) over BLAKE2b, for keys no longer than a block. */
function hmac(crypto: NoisePrimitives, key: Uint8Array, data: Uint8Array) {
  const pad = (value: number) => {
    const block = new Uint8Array(BLOCK_BYTES).fill(value);
    for (let i = 0; i < key.length; i++) block[i] ^= key[i];
    return block;
  };
  return crypto.hash(joinBytes(pad(0x5c), crypto.hash(joinBytes(pad(0x36), data))));
}

function checked(value: Uint8Array, length: number, what: string) {
  if (value.length !== length) throw new Error(`Invalid ${what}`);
  return value;
}

/** Everything both sides do the same way: the symmetric state after each token. */
class Transcript {
  #crypto: NoisePrimitives;
  #chain: Uint8Array;
  #key = new Uint8Array(0);
  hash: Uint8Array;
  constructor(
    crypto: NoisePrimitives,
    prologue: Uint8Array,
    sender: Uint8Array,
    recipient: Uint8Array,
  ) {
    this.#crypto = crypto;
    // The name is shorter than the hash, so it is used as it is, padded with zeros.
    this.hash = new Uint8Array(HASH_BYTES);
    this.hash.set(new TextEncoder().encode(NOISE_NAME));
    this.#chain = this.hash;
    this.mixHash(prologue);
    this.mixHash(sender);
    this.mixHash(recipient);
  }
  mixHash(data: Uint8Array) {
    this.hash = this.#crypto.hash(joinBytes(this.hash, data));
  }
  mixKey(shared: Uint8Array) {
    checked(shared, DH_BYTES, 'shared key');
    // An all-zero result means the other public key was chosen to make the secret predictable.
    if (shared.every(value => value === 0)) throw new Error('Invalid public key');
    const temporary = hmac(this.#crypto, this.#chain, shared);
    this.#chain = hmac(this.#crypto, temporary, new Uint8Array([1]));
    this.#key = hmac(this.#crypto, temporary, joinBytes(this.#chain, new Uint8Array([2]))).slice(
      0,
      32,
    );
  }
  encrypt(plain: Uint8Array) {
    const sealed = this.#crypto.seal(this.#key, FIRST_NONCE, this.hash, plain);
    this.mixHash(sealed);
    return sealed;
  }
  decrypt(sealed: Uint8Array) {
    const plain = this.#crypto.open(this.#key, FIRST_NONCE, this.hash, sealed);
    this.mixHash(sealed);
    return plain;
  }
}

/** Seals one message. `ephemeral` is only for test vectors: leave it out so a fresh one is made. */
export function noiseSeal(
  crypto: NoisePrimitives,
  input: {
    prologue: Uint8Array;
    secret: Uint8Array;
    recipient: Uint8Array;
    plain: Uint8Array;
    ephemeral?: Uint8Array;
  },
) {
  const secret = checked(input.secret, DH_BYTES, 'private key');
  const recipient = checked(input.recipient, DH_BYTES, 'public key');
  const ephemeral = checked(input.ephemeral ?? newSecret(crypto), DH_BYTES, 'ephemeral key');
  const state = new Transcript(crypto, input.prologue, crypto.publicKey(secret), recipient);
  const shown = crypto.publicKey(ephemeral);
  state.mixHash(shown);
  state.mixKey(crypto.sharedKey(ephemeral, recipient));
  state.mixKey(crypto.sharedKey(secret, recipient));
  const sealed = state.encrypt(input.plain);
  if (!input.ephemeral) ephemeral.fill(0);
  return { message: joinBytes(shown, sealed), hash: state.hash };
}

/** Opens one message. Throws unless this sender sealed exactly it, with this prologue, for this key. */
export function noiseOpen(
  crypto: NoisePrimitives,
  input: { prologue: Uint8Array; secret: Uint8Array; sender: Uint8Array; message: Uint8Array },
) {
  const secret = checked(input.secret, DH_BYTES, 'private key');
  const sender = checked(input.sender, DH_BYTES, 'public key');
  if (input.message.length < DH_BYTES + TAG_BYTES) throw new Error('Message is too short');
  const state = new Transcript(crypto, input.prologue, sender, crypto.publicKey(secret));
  const ephemeral = input.message.slice(0, DH_BYTES);
  state.mixHash(ephemeral);
  state.mixKey(crypto.sharedKey(secret, ephemeral));
  state.mixKey(crypto.sharedKey(secret, sender));
  const plain = state.decrypt(input.message.slice(DH_BYTES));
  return { plain, hash: state.hash };
}

/** A new X25519 private key. A source that returns nothing useful is treated as broken. */
export function newSecret(crypto: NoisePrimitives) {
  const secret = checked(crypto.random(DH_BYTES), DH_BYTES, 'random data');
  if (secret.every(value => value === secret[0])) throw new Error('No secure random source.');
  return secret;
}
