import sodium from 'libsodium-wrappers-sumo';
import {
  openChannelMessage,
  sealChannelMessage,
  type Signed,
  type Signer,
} from '../../packages/agent-core/channel-messages.ts';
import {
  MAX_CHANNEL_TEXT_BYTES,
  parseChannelEnvelope,
} from '../../packages/protocol/channel-message.ts';
import { validText, type Content } from '../../packages/protocol/content.ts';
import {
  ENCRYPTED_HEADER_BYTES,
  ENCRYPTED_OFFSETS,
  parseEncryptedHeader,
} from '../../packages/protocol/encrypted-message.ts';
import { sodiumPrimitives } from './private-crypto.ts';
import { newChain, validRotationHours, validTeamKeys, type TeamKeys } from './team.ts';

export const ENCRYPTION_VAULT_KEY = 'reaper-mesh.crypto-vault.v1';
export const ENCRYPTION_POLICY_KEY = 'reaper-mesh.crypto-policy.v1';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
await sodium.ready;

/** `replaced` marks a key a scanned code took over from. It still opens messages but never sends (D70). */
type KeyRecord = {
  channel: number;
  keyId: string;
  epoch: number;
  keyHex: string;
  replaced?: true;
};
/** How a scanned key compares with the one a channel sends with here. */
export type KeyMatch = 'none' | 'same' | 'newer' | 'older' | 'different';
export type TeamRole = 'member' | 'relay';
type TeamRadio = { role: TeamRole; deviceKey: string };
type TeamRecord = TeamKeys & { radios: Record<string, TeamRadio>; advancedAt: number };
type VaultRecord = { v: 1; keys: KeyRecord[]; seen: [string, string][]; team?: TeamRecord };
type StoredVault = {
  version: 1;
  salt: string;
  nonce: string;
  ciphertext: string;
  credential: 'pin';
};
export type Decryption =
  | {
      state: 'decrypted';
      text: string;
      /** When its sender says it was written. Absent from messages in the first format. */
      writtenAt?: number;
      signed?: Signed;
    }
  /** Key traffic for this channel, which is never shown as a message. */
  | { state: 'control'; text: ''; content: Content; signed?: Signed }
  | {
      state:
        | 'key-needed'
        | 'invalid'
        | 'replay'
        | 'plaintext-rejected'
        | 'locked'
        | 'unsupported'
        | 'newer';
      text: string;
    };

export const KEY_BUNDLE_PREFIX = 'RMKEY1.';

/**
 * Keys kept in one browser, counting every generation of every channel. At the limit the oldest
 * replaced generation goes first, and a channel's current key is never dropped to make room.
 */
export const MAX_KEYS = 512;

function hex(bytes: Uint8Array) {
  return sodium.to_hex(bytes);
}
function fromHex(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/u.test(value)) throw new Error('Malformed hexadecimal data');
  return sodium.from_hex(value);
}
function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function canonicalNode(id: string) {
  return /^heltec-[0-9a-f]{12}$/u.test(id) ? `node-0000${id.slice(7)}` : id;
}
function cleanText(bytes: Uint8Array) {
  const text = textDecoder.decode(bytes);
  if (
    !text ||
    textEncoder.encode(text).length !== bytes.length ||
    /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text)
  )
    throw new Error('invalid message text');
  return text;
}
function contextBytes(channel: number, sender: string, destination: string) {
  return textEncoder.encode(
    JSON.stringify([
      channel,
      canonicalNode(sender),
      destination === 'broadcast' ? 'broadcast' : canonicalNode(destination),
    ]),
  );
}
function aad(header: Uint8Array, channel: number, sender: string, destination: string) {
  return concat(
    header.subarray(0, ENCRYPTED_OFFSETS.nonce),
    header.subarray(ENCRYPTED_OFFSETS.messageId, ENCRYPTED_HEADER_BYTES),
    contextBytes(channel, sender, destination),
  );
}
function validateChannel(channel: number) {
  if (!Number.isInteger(channel) || channel < 0 || channel >= 0xffffffff)
    throw new Error('invalid channel');
}

/** Public is always open (D72), so no key for it is ever made, taken in, given out or used. */
function refusePublic(channel: number) {
  if (channel === 0) throw new Error("Public is open to everyone and can't have a key.");
}

/** The key a channel sends with: the highest number among those no scanned code has replaced. */
function currentKey(keys: readonly KeyRecord[], channel: number) {
  if (channel === 0) return undefined;
  return keys
    .filter(key => key.channel === channel && !key.replaced)
    .sort((a, b) => b.epoch - a.epoch)[0];
}

/** Agent-only channel key vault, keyed by channel ID. The device sees only the sealed envelope. */
/**
 * Reads a key bundle without saving anything, so a bad one is refused before anything changes.
 * Throws with a message fit to show the user.
 */
export function parseKeyBundle(bundle: string) {
  if (!bundle.startsWith(KEY_BUNDLE_PREFIX))
    throw new Error('Key transfer must start with RMKEY1.');
  let raw: { format?: unknown; channel?: unknown; epoch?: unknown; keyId?: unknown; key?: unknown };
  try {
    raw = JSON.parse(
      textDecoder.decode(
        sodium.from_base64(
          bundle.slice(KEY_BUNDLE_PREFIX.length),
          sodium.base64_variants.URLSAFE_NO_PADDING,
        ),
      ),
    );
  } catch {
    throw new Error('Key transfer is invalid.');
  }
  if (
    raw?.format !== 'RMKEY1' ||
    !Number.isInteger(raw.epoch) ||
    Number(raw.epoch) < 1 ||
    typeof raw.key !== 'string' ||
    typeof raw.keyId !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(raw.key)
  )
    throw new Error('Key transfer fields are invalid.');
  const key = fromHex(raw.key);
  const intact = hex(sodium.crypto_generichash(8, key, null)) === raw.keyId;
  sodium.memzero(key);
  if (!intact) throw new Error('Key transfer integrity check failed.');
  return {
    channel: Number.isInteger(raw.channel) ? Number(raw.channel) : undefined,
    epoch: Number(raw.epoch),
    keyId: raw.keyId,
  };
}

export class EncryptionVault {
  #storage: Pick<Storage, 'getItem' | 'setItem'>;
  #writable: () => boolean;
  #vaultKey: Uint8Array | undefined;
  #salt: Uint8Array | undefined;
  #keys: KeyRecord[] = [];
  #team: TeamRecord | undefined;
  #droppedOldTeam = false;
  #seen = new Map<string, string>();
  #policies = new Set<number>();
  #exists = false;
  #unprotected = false;
  constructor(storage: Pick<Storage, 'getItem' | 'setItem'>, writable: () => boolean = () => true) {
    this.#storage = storage;
    this.#writable = writable;
    this.#exists = !!storage.getItem(ENCRYPTION_VAULT_KEY);
    if (this.#exists) {
      try {
        const stored = JSON.parse(storage.getItem(ENCRYPTION_VAULT_KEY)!);
        if (stored.version === 2 && stored.protection === 'none') {
          this.#loadRecord(stored.record);
          this.#unprotected = true;
        } else if (stored.version !== 1 || stored.credential !== 'pin') throw new Error();
      } catch {
        throw new Error('Saved keys are damaged; the original data was preserved.');
      }
    } else this.#unprotected = true;
    const saved = storage.getItem(ENCRYPTION_POLICY_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as { version?: unknown; required?: unknown };
        if (
          parsed.version !== 1 ||
          !Array.isArray(parsed.required) ||
          parsed.required.some(
            (n: unknown) => !Number.isInteger(n) || Number(n) < 0 || Number(n) >= 0xffffffff,
          )
        )
          throw new Error();
        this.#policies = new Set(parsed.required as number[]);
      } catch {
        throw new Error('Encryption policy is malformed; it was preserved and sending is blocked.');
      }
    }
  }
  get protected() {
    return this.#exists && !this.#unprotected;
  }
  get exists() {
    return this.#exists;
  }
  get unlocked() {
    return this.#unprotected || !!this.#vaultKey;
  }
  get requiredChannels() {
    return [...new Set([...this.#policies, ...this.#keys.map(key => key.channel)])]
      .filter(channel => channel !== 0)
      .sort((a, b) => a - b);
  }
  /**
   * A channel with a key is always encrypted (D69). The saved list says so too, for while the keys are
   * locked or if they are lost.
   */
  isRequired(channel: number) {
    return channel !== 0 && (this.#policies.has(channel) || this.hasKey(channel));
  }
  hasKey(channel: number) {
    return !!this.#current(channel);
  }
  /** The team this browser belongs to. Holds secrets, so it is for the network page only. */
  get team(): TeamKeys | undefined {
    if (!this.#team) return undefined;
    const { name, generation, epoch, relayChain, teamChain, proofSeed, proofStart, rotationHours } =
      this.#team;
    return { name, generation, epoch, relayChain, teamChain, proofSeed, proofStart, rotationHours };
  }
  /** A team saved before rotation existed was removed when this vault opened. */
  get droppedOldTeam() {
    return this.#droppedOldTeam;
  }
  /** When this browser last made or saw an advance, which schedules its next one. */
  get teamAdvancedAt() {
    return this.#team?.advancedAt;
  }
  setTeam(keys: TeamKeys, now = Date.now()) {
    this.#assertUnlocked();
    if (!validTeamKeys(keys)) throw new Error('This team is invalid.');
    this.#saveTeam({ ...keys, radios: {}, advancedAt: now });
  }
  /** Saves the team at a later epoch. Only the new chains are kept, so older keys are gone. */
  advanceTeam(keys: TeamKeys, now = Date.now()) {
    this.#assertUnlocked();
    if (!this.#team) throw new Error('Join a team first.');
    if (!validTeamKeys(keys) || keys.epoch < this.#team.epoch)
      throw new Error('This team is invalid.');
    this.#saveTeam({ ...this.#team, ...keys, advancedAt: now });
  }
  setTeamRotation(hours: number) {
    this.#assertUnlocked();
    if (!this.#team) throw new Error('Join a team first.');
    if (!validRotationHours(hours)) throw new Error('Choose between 6 hours and 7 days.');
    this.#saveTeam({ ...this.#team, rotationHours: hours });
  }
  leaveTeam() {
    this.#assertUnlocked();
    this.#saveTeam(undefined);
  }
  teamRadioRole(device: string): TeamRole | undefined {
    return this.#team?.radios[device]?.role;
  }
  /** Records a radio's role, and gives it a device key of its own that later rekeying will use. */
  enrollTeamRadio(device: string, role: TeamRole) {
    this.#assertUnlocked();
    if (!this.#team) throw new Error('Join a team first.');
    const deviceKey = this.#team.radios[device]?.deviceKey ?? newChain();
    if (!this.#team.radios[device] && Object.keys(this.#team.radios).length >= 256)
      throw new Error('This browser has set up too many radios.');
    this.#saveTeam({
      ...this.#team,
      radios: { ...this.#team.radios, [device]: { role, deviceKey } },
    });
    return { deviceKey };
  }
  #saveTeam(next: TeamRecord | undefined) {
    const prior = this.#team;
    this.#team = next;
    try {
      this.#save();
    } catch (error) {
      this.#team = prior;
      throw error;
    }
  }
  /** Opens keys saved with a PIN. */
  unlock(pin: string) {
    if (!this.#writable())
      throw new Error(
        'This tab is read-only; open the tab that is connected to your radio to manage keys.',
      );
    const raw = this.#storage.getItem(ENCRYPTION_VAULT_KEY);
    if (!raw) throw new Error('Key vault disappeared.');
    let stored: StoredVault;
    try {
      stored = JSON.parse(raw) as StoredVault;
    } catch {
      throw new Error('Key vault is malformed; it was preserved.');
    }
    if (stored.version !== 1) throw new Error('Unsupported key vault version.');
    const salt = fromHex(stored.salt),
      nonce = fromHex(stored.nonce),
      ciphertext = fromHex(stored.ciphertext);
    if (
      salt.length !== sodium.crypto_pwhash_SALTBYTES ||
      nonce.length !== sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES
    )
      throw new Error('Key vault framing is invalid.');
    const key = this.#derive(pin, salt);
    try {
      const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        ciphertext,
        textEncoder.encode('Reaper Mesh key vault v1'),
        nonce,
        key,
      );
      const record = JSON.parse(textDecoder.decode(plaintext)) as VaultRecord;
      this.#loadRecord(record);
      this.#vaultKey = key;
      this.#salt = salt;
    } catch {
      sodium.memzero(key);
      throw new Error('Incorrect PIN or damaged key vault.');
    }
  }
  /** Encrypts all saved keys with the app PIN. */
  setPin(pin: string, confirmation: string) {
    this.#assertUnlocked();
    if (!/^[0-9]{4,6}$/u.test(pin)) throw new Error('Use 4–6 numbers.');
    if (pin !== confirmation) throw new Error('PINs do not match.');
    const previousKey = this.#vaultKey!,
      previousSalt = this.#salt!,
      previousUnprotected = this.#unprotected;
    const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
    const key = this.#derive(pin, salt);
    this.#vaultKey = key;
    this.#salt = salt;
    this.#unprotected = false;
    try {
      this.#save();
      this.#exists = true;
      if (previousKey) sodium.memzero(previousKey);
    } catch (error) {
      sodium.memzero(key);
      this.#vaultKey = previousKey;
      this.#salt = previousSalt;
      this.#unprotected = previousUnprotected;
      throw error;
    }
  }
  /** Removing protection preserves keys but stores them without a password. */
  removeProtection() {
    this.#assertUnlocked();
    const record = JSON.stringify({ version: 2, protection: 'none', record: this.#record() });
    this.#storage.setItem(ENCRYPTION_VAULT_KEY, record);
    if (this.#vaultKey) sodium.memzero(this.#vaultKey);
    this.#vaultKey = undefined;
    this.#salt = undefined;
    this.#unprotected = true;
    this.#exists = true;
  }
  lock() {
    if (!this.#unprotected) this.#lock();
  }
  dispose() {
    this.#lock();
    this.#unprotected = false;
  }

  /** Creates the key for a channel that has none. Only a scanned code replaces a key (D68, D70). */
  generate(channel: number) {
    validateChannel(channel);
    refusePublic(channel);
    this.#assertUnlocked();
    if (this.#current(channel)) throw new Error('This channel already has a key.');
    const epoch = 1;
    const raw = sodium.randombytes_buf(32),
      record = {
        channel,
        epoch,
        keyId: hex(sodium.crypto_generichash(8, raw, null)),
        keyHex: hex(raw),
      };
    sodium.memzero(raw);
    this.#addKey(record);
    return { epoch, keyId: record.keyId };
  }
  /** Deletes the channel's keys and requirement from this browser: back to unencrypted. */
  reset(channel: number) {
    validateChannel(channel);
    this.#assertUnlocked();
    const prior = this.#keys;
    this.#keys = prior.filter(key => key.channel !== channel);
    try {
      this.#save();
      this.#setPolicy(channel, false);
    } catch (error) {
      this.#keys = prior;
      throw error;
    }
  }
  exportBundle(channel: number) {
    refusePublic(channel);
    const key = this.#current(channel);
    if (!key) throw new Error('No channel key is available.');
    const bundle = JSON.stringify({
      format: 'RMKEY1',
      channel,
      epoch: key.epoch,
      keyId: key.keyId,
      key: key.keyHex,
    });
    return `RMKEY1.${sodium.to_base64(textEncoder.encode(bundle), sodium.base64_variants.URLSAFE_NO_PADDING)}`;
  }
  /** How a code's key compares with the one this channel sends with, to ask before replacing it. */
  keyMatch(bundle: string, channel: number): KeyMatch {
    const { keyId, epoch } = parseKeyBundle(bundle);
    const held = this.#current(channel);
    if (!held) return 'none';
    if (held.keyId === keyId && held.epoch === epoch) return 'same';
    return epoch > held.epoch ? 'newer' : epoch < held.epoch ? 'older' : 'different';
  }
  /**
   * Saves a code's key and sends with it from now on. A key that isn't newer than the one held needs
   * `replace`, which means the person was asked. The key it takes over from stays for reading only.
   */
  importBundle(bundle: string, channel: number, replace = false) {
    validateChannel(channel);
    refusePublic(channel);
    this.#assertUnlocked();
    if (!bundle.startsWith('RMKEY1.')) throw new Error('Key transfer must start with RMKEY1.');
    let raw: { format?: unknown; epoch?: unknown; keyId?: unknown; key?: unknown };
    try {
      raw = JSON.parse(
        textDecoder.decode(
          sodium.from_base64(bundle.slice(7), sodium.base64_variants.URLSAFE_NO_PADDING),
        ),
      );
    } catch {
      throw new Error('Key transfer is invalid.');
    }
    if (
      raw?.format !== 'RMKEY1' ||
      !Number.isInteger(raw.epoch) ||
      Number(raw.epoch) < 1 ||
      typeof raw.key !== 'string' ||
      typeof raw.keyId !== 'string'
    )
      throw new Error('Key transfer fields are invalid.');
    const key = fromHex(raw.key);
    if (key.length !== 32 || hex(sodium.crypto_generichash(8, key, null)) !== raw.keyId)
      throw new Error('Key transfer integrity check failed.');
    const record: KeyRecord = {
      channel,
      epoch: Number(raw.epoch),
      keyId: raw.keyId,
      keyHex: raw.key,
    };
    sodium.memzero(key);
    this.#validateKey(record);
    const match = this.keyMatch(bundle, channel);
    if (!replace && (match === 'different' || match === 'older'))
      throw new Error('This channel already has a different key.');
    this.#addKey(record);
  }
  /** Saves a key as its channel's current one and requires encryption, or leaves all as it was. */
  #addKey(record: KeyRecord) {
    const prior = this.#keys;
    const isRecord = (item: KeyRecord) =>
      item.channel === record.channel && item.epoch === record.epoch && item.keyId === record.keyId;
    const next = prior.map(item =>
      item.channel !== record.channel
        ? item
        : isRecord(item)
          ? record
          : { ...item, replaced: true as const },
    );
    if (!prior.some(isRecord)) next.push(record);
    this.#keys = this.#withRoom(next);
    try {
      this.#save();
      this.#setPolicy(record.channel, true);
    } catch (error) {
      this.#keys = prior;
      throw error;
    }
  }
  /** The keys within the limit, giving up the oldest generations that have been replaced. */
  #withRoom(keys: readonly KeyRecord[]) {
    const current = new Set(
      [...new Set(keys.map(key => key.channel))].map(channel => currentKey(keys, channel)),
    );
    let excess = keys.length - MAX_KEYS;
    const kept = keys.filter(key => current.has(key) || excess-- <= 0);
    if (kept.length > MAX_KEYS)
      throw new Error(
        `This browser already holds keys for ${MAX_KEYS} channels. Remove one you no longer use.`,
      );
    return kept;
  }
  /**
   * Encrypts a message for everyone on a channel. `sign` proves who wrote it. Without it the message
   * says that it isn't signed (D79).
   */
  encrypt(
    message: string | Content,
    channel: number,
    sender: string,
    sign?: Signer,
    now = Date.now(),
  ) {
    validateChannel(channel);
    refusePublic(channel);
    this.#assertUnlocked();
    const key = this.#current(channel);
    if (!key) throw new Error('Channel encryption is required but its key is missing.');
    if (
      typeof message === 'string' &&
      (!validText(message) || textEncoder.encode(message).length > MAX_CHANNEL_TEXT_BYTES)
    )
      throw new Error(`Encrypted messages must be 1–${MAX_CHANNEL_TEXT_BYTES} UTF-8 bytes.`);
    const raw = fromHex(key.keyHex);
    try {
      return sealChannelMessage(sodiumPrimitives, {
        key: { key: raw, keyId: key.keyId },
        channel,
        sender,
        content:
          typeof message === 'string' ? { kind: 'text', text: message, writtenAt: now } : message,
        sign,
      });
    } finally {
      sodium.memzero(raw);
    }
  }
  /**
   * What the radio needs to recognize a channel's packets, which don't name it (D77). It comes from
   * the channel's key and says nothing about it, so the radio still can't read a message.
   */
  addressKeys(): { channel: number; key: string }[] {
    if (!this.unlocked) return [];
    const channels = [...new Set(this.#keys.map(key => key.channel))];
    return channels.flatMap(channel => {
      const key = this.#current(channel);
      if (!key) return [];
      const id = new Uint8Array(4);
      new DataView(id.buffer).setUint32(0, channel, true);
      const digest = sodium.crypto_generichash(
        64,
        concat(textEncoder.encode('Reaper Mesh channel address'), fromHex(key.keyHex), id),
        null,
      );
      return [{ channel, key: hex(digest.subarray(0, 32)) }];
    });
  }
  decrypt(
    envelope: Uint8Array,
    channel: number,
    sender: string,
    destination: string,
    transportIdentity?: string,
  ): Decryption {
    if (parseChannelEnvelope(envelope))
      return this.#open(envelope, channel, sender, destination, transportIdentity);
    // The first format, which only saved messages still have.
    const header = parseEncryptedHeader(envelope);
    if (!header)
      return {
        state: 'unsupported',
        text: 'Unsupported message · this app cannot read its format',
      };
    if (header.channel !== channel)
      return { state: 'invalid', text: 'Encrypted message · channel mismatch' };
    if (!this.unlocked) return { state: 'locked', text: 'Encrypted message · unlock the app' };
    const key = this.#keys.find(
      item =>
        channel !== 0 &&
        item.channel === channel &&
        item.epoch === header.epoch &&
        item.keyId === header.keyId,
    );
    if (!key)
      return {
        state: 'key-needed',
        text: `Encrypted message · key ${header.keyId.slice(0, 8)} / epoch ${header.epoch} unavailable`,
      };
    const replayId = `${key.keyId}:${hex(header.messageId)}`;
    let plaintext: Uint8Array;
    try {
      plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        envelope.subarray(ENCRYPTED_HEADER_BYTES),
        aad(envelope, channel, sender, destination),
        header.nonce,
        fromHex(key.keyHex),
      );
    } catch {
      return { state: 'invalid', text: 'Encrypted message · authentication failed' };
    }
    const refused = this.#firstTime(replayId, transportIdentity);
    if (refused) {
      sodium.memzero(plaintext);
      return refused;
    }
    try {
      return { state: 'decrypted', text: cleanText(plaintext) };
    } catch {
      return { state: 'invalid', text: 'Encrypted message · invalid plaintext' };
    } finally {
      sodium.memzero(plaintext);
    }
  }
  /** Why a message can't count as new: another radio message carried it before, or it can't be kept. */
  #firstTime(replayId: string, transportIdentity: string | undefined): Decryption | undefined {
    if (!transportIdentity) return undefined;
    const prior = this.#seen.get(replayId);
    if (prior === transportIdentity) return undefined;
    if (prior) return { state: 'replay', text: 'Encrypted duplicate suppressed' };
    if (!this.#writable())
      return {
        state: 'locked',
        text: 'Encrypted message · this tab cannot update replay protection',
      };
    this.#seen.set(replayId, transportIdentity);
    while (this.#seen.size > 1024) this.#seen.delete(this.#seen.keys().next().value!);
    try {
      this.#save();
    } catch {
      this.#seen.delete(replayId);
      return { state: 'locked', text: 'Encrypted message · replay state could not be saved' };
    }
    return undefined;
  }
  #open(
    envelope: Uint8Array,
    channel: number,
    sender: string,
    destination: string,
    transportIdentity: string | undefined,
  ): Decryption {
    if (channel === 0 || destination !== 'broadcast')
      return { state: 'invalid', text: 'Encrypted message · not on a private channel' };
    if (!this.unlocked) return { state: 'locked', text: 'Encrypted message · unlock the app' };
    const keys = this.#keys
      .filter(item => item.channel === channel)
      .map(item => ({ keyId: item.keyId, key: fromHex(item.keyHex) }));
    const opened = openChannelMessage(sodiumPrimitives, { envelope, keys, channel, sender });
    for (const { key } of keys) sodium.memzero(key);
    if (opened === 'key-needed')
      return { state: 'key-needed', text: 'Encrypted message · its key is not in this browser' };
    if (opened === 'invalid')
      return { state: 'invalid', text: 'Encrypted message · authentication failed' };
    const { content, signed, keyId, nonce } = opened;
    const refused = this.#firstTime(`${keyId}:${nonce.slice(0, 32)}`, transportIdentity);
    if (refused) return refused;
    if (content.kind === 'unknown')
      return { state: 'newer', text: 'Encrypted message · from a newer app' };
    const proof = signed ? { signed } : {};
    return content.kind === 'text'
      ? { state: 'decrypted', text: content.text, writtenAt: content.writtenAt, ...proof }
      : { state: 'control', text: '', content, ...proof };
  }
  #record(): VaultRecord {
    return {
      v: 1,
      keys: this.#keys,
      seen: [...this.#seen],
      ...(this.#team ? { team: this.#team } : {}),
    };
  }
  #loadRecord(record: VaultRecord) {
    if (
      !record ||
      record.v !== 1 ||
      !Array.isArray(record.keys) ||
      !Array.isArray(record.seen) ||
      record.keys.length > MAX_KEYS ||
      record.seen.length > 1024
    )
      throw new Error('Invalid saved keys.');
    for (const key of record.keys) this.#validateKey(key);
    for (const row of record.seen)
      if (
        !Array.isArray(row) ||
        row.length !== 2 ||
        row.some(value => typeof value !== 'string' || value.length > 512)
      )
        throw new Error('Invalid replay record.');
    // A team from before rotation can't work with current firmware, and treating it as damage would
    // lock away this browser's channel keys too. It goes, and the network page says so (D52).
    if (record.team && !('proofSeed' in record.team)) {
      record = { ...record };
      delete record.team;
      this.#droppedOldTeam = true;
    }
    if (record.team !== undefined) {
      const radios = Object.values(record.team?.radios ?? { bad: undefined });
      if (
        !validTeamKeys(record.team) ||
        !Number.isFinite(record.team.advancedAt) ||
        radios.length > 256 ||
        radios.some(
          radio =>
            !radio ||
            (radio.role !== 'member' && radio.role !== 'relay') ||
            !/^[0-9a-f]{64}$/u.test(radio.deviceKey),
        )
      )
        throw new Error('Invalid saved team.');
    }
    this.#team = record.team;
    this.#keys = record.keys;
    this.#seen = new Map(record.seen);
  }
  #current(channel: number) {
    return currentKey(this.#keys, channel);
  }
  #validateKey(key: KeyRecord) {
    if (
      !key ||
      !Number.isInteger(key.channel) ||
      key.channel < 0 ||
      key.channel >= 0xffffffff ||
      !Number.isInteger(key.epoch) ||
      key.epoch < 1 ||
      key.epoch > 0xffffffff ||
      !/^[0-9a-f]{16}$/u.test(key.keyId) ||
      !/^[0-9a-f]{64}$/u.test(key.keyHex) ||
      hex(sodium.crypto_generichash(8, fromHex(key.keyHex), null)) !== key.keyId
    )
      throw new Error('Invalid channel key record.');
  }
  #setPolicy(channel: number, required: boolean) {
    const next = new Set(this.#policies);
    if (required) next.add(channel);
    else next.delete(channel);
    this.#savePolicies(next);
    this.#policies = next;
  }
  #savePolicies(policies: Set<number>) {
    this.#storage.setItem(
      ENCRYPTION_POLICY_KEY,
      JSON.stringify({ version: 1, required: [...policies].sort((a, b) => a - b) }),
    );
  }
  #derive(pin: string, salt: Uint8Array) {
    return sodium.crypto_pwhash(
      32,
      pin,
      salt,
      sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
      sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    );
  }
  #save() {
    this.#assertUnlocked();
    if (this.#unprotected) {
      this.#storage.setItem(
        ENCRYPTION_VAULT_KEY,
        JSON.stringify({ version: 2, protection: 'none', record: this.#record() }),
      );
      this.#exists = true;
      return;
    }
    const plaintext = textEncoder.encode(JSON.stringify(this.#record()));
    const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      plaintext,
      textEncoder.encode('Reaper Mesh key vault v1'),
      null,
      nonce,
      this.#vaultKey!,
    );
    try {
      this.#storage.setItem(
        ENCRYPTION_VAULT_KEY,
        JSON.stringify({
          version: 1,
          salt: hex(this.#salt!),
          nonce: hex(nonce),
          ciphertext: hex(ciphertext),
          credential: 'pin',
        } satisfies StoredVault),
      );
    } finally {
      sodium.memzero(plaintext);
      sodium.memzero(nonce);
      sodium.memzero(ciphertext);
    }
  }
  #assertUnlocked() {
    if (!this.unlocked) throw new Error('Unlock the local encryption vault first.');
    if (!this.#writable())
      throw new Error(
        'This tab is read-only; open the tab that is connected to your radio to manage keys.',
      );
  }
  #lock() {
    if (this.#vaultKey) sodium.memzero(this.#vaultKey);
    for (const key of this.#keys) {
      const bytes = fromHex(key.keyHex);
      sodium.memzero(bytes);
    }
    this.#vaultKey = undefined;
    this.#salt = undefined;
    this.#keys = [];
    this.#team = undefined;
    this.#seen.clear();
  }
}
