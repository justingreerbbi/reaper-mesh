/**
 * Firmware images sent to a radio over the connection the app already has (D91): what an image says
 * about itself, and the blocks it travels in. The firmware's side is reaper/update.hpp.
 */
import { encodeFrame } from './framing.ts';

/** The welcome feature of a radio that can be updated this way. */
export const UPDATE_FEATURE = 33554432;
/** The first byte of a payload of raw bytes, where a message has 1. */
const BULK_PAYLOAD = 2;
const BULK_FIRMWARE = 1;

export interface FirmwareName {
  /** As in agents/boards.json, such as `heltec-v4`. */
  board: string;
  /** Such as `heltec-v4-reaper-mesh-v0.19.0`. */
  firmware: string;
}
const PREFIX = [1, ...[...'reaper-fw:'].map(letter => letter.charCodeAt(0))];

/** The board and version an image was built for, which every image carries once. */
export function readFirmwareName(image: Uint8Array): FirmwareName | undefined {
  for (let at = image.indexOf(1); at >= 0; at = image.indexOf(1, at + 1)) {
    if (!PREFIX.every((byte, i) => image[at + i] === byte)) continue;
    const start = at + PREFIX.length;
    const end = image.indexOf(2, start);
    if (end < 0 || end - start > 99) continue;
    const [board, firmware, ...rest] = String.fromCharCode(...image.subarray(start, end)).split(
      ':',
    );
    if (!rest.length && /^[a-z0-9-]+$/.test(board) && /^[A-Za-z0-9_.-]+$/.test(firmware ?? ''))
      return { board, firmware };
  }
  return undefined;
}

/** `heltec-reaper-mesh-v0.19.0` → `0.19.0`. */
export const firmwareVersion = (firmware: string) =>
  /-v(\d+\.\d+\.\d+.*)$/.exec(firmware)?.[1] ?? firmware;

/** Below zero if `a` is older than `b`, above zero if newer. Undefined if either has no version. */
export function compareFirmware(a: string, b: string): number | undefined {
  const [left, right] = [a, b].map(name =>
    /-v(\d+)\.(\d+)\.(\d+)/.exec(name)?.slice(1).map(Number),
  );
  if (!left || !right) return undefined;
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

/** One framed block of an image, ready to send. */
export function firmwareBlock(
  image: Uint8Array,
  sha256: string,
  offset: number,
  blockBytes: number,
): Uint8Array {
  const data = image.subarray(offset, offset + blockBytes);
  const payload = new Uint8Array(10 + data.length);
  payload[0] = BULK_PAYLOAD;
  payload[1] = BULK_FIRMWARE;
  new DataView(payload.buffer).setUint32(2, offset, true);
  for (let i = 0; i < 4; i++) payload[6 + i] = parseInt(sha256.slice(2 * i, 2 * i + 2), 16);
  payload.set(data, 10);
  return encodeFrame(payload);
}

/** The other way around, for simulated radios. */
export function readFirmwareBlock(payload: Uint8Array) {
  if (payload[0] !== BULK_PAYLOAD || payload[1] !== BULK_FIRMWARE || payload.length <= 10)
    return undefined;
  return {
    offset: new DataView(payload.buffer, payload.byteOffset).getUint32(2, true),
    hash: [...payload.subarray(6, 10)].map(byte => byte.toString(16).padStart(2, '0')).join(''),
    data: payload.slice(10),
  };
}
