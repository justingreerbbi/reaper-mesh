/**
 * A position shared with chosen people or private channels (D76). It travels as the text of a private
 * direct message or an encrypted channel message, so devices carry it like any other and only the
 * people it is for can read it. Apps take it off the message list and show it on the map.
 *
 *   "RLOC1:" + base64url of 15 bytes: kind and precision | latitude 4 | longitude 4 | sent 4 | minutes 2
 *
 * The first byte is 0 to 2 for a position with that precision, or 16 for "stopped sharing", whose
 * other fields but the time are zero. Numbers are little-endian. Coordinates use the settings record's
 * form: 1e-7 degrees from -90 and -180. `sent` is in seconds since 1970, and `minutes` is how much
 * longer it is shared for, or 0 for no end.
 */
export const LOCATION_PREFIX = 'RLOC1:';
const BYTES = 15;
const STOPPED = 16;
/** Up to 45 days, far beyond any choice in the apps. */
export const MAX_SHARE_MINUTES = 0xffff;

/** Metres a position is rounded to. Zero is exact. */
export const PRECISION_METERS = Object.freeze([0, 100, 1000] as const);
export type Precision = 0 | 1 | 2;
export type Point = Readonly<{ latitude: number; longitude: number }>;
export type SharedLocation = Readonly<
  | { kind: 'position'; at: Point; precision: Precision; sentAt: number; minutes: number }
  | { kind: 'stopped'; sentAt: number }
>;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Written out because the phone app has no `btoa`. 15 bytes need no padding. */
function toText(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const group = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    for (const shift of [18, 12, 6, 0]) text += ALPHABET[(group >> shift) & 63];
  }
  return text;
}
function toBytes(text: string) {
  const bytes = new Uint8Array((text.length / 4) * 3);
  for (let i = 0, at = 0; i < text.length; i += 4) {
    let group = 0;
    for (const letter of text.slice(i, i + 4)) {
      const value = ALPHABET.indexOf(letter);
      if (value < 0) return undefined;
      group = (group << 6) | value;
    }
    bytes[at++] = group >> 16;
    bytes[at++] = group >> 8;
    bytes[at++] = group;
  }
  return bytes;
}

const toWire = (value: number, limit: number) => Math.round((value + limit) * 1e7);
const fromWire = (value: number, limit: number) => value / 1e7 - limit;
const inRange = (value: number, limit: number) =>
  Number.isFinite(value) && Math.abs(value) <= limit;

/** Metres to a degree of latitude. */
const METERS_PER_DEGREE = 111_320;
/**
 * Moves a point to the middle of the grid square it is in, so where in the square someone is never
 * leaves the app. The grid is fixed: averaging many updates tells no more than one does.
 */
export function roundPoint(at: Point, precision: Precision): Point {
  const meters = PRECISION_METERS[precision];
  if (!meters) return at;
  const middle = (value: number, step: number, limit: number) =>
    Math.max(-limit, Math.min(limit, (Math.floor(value / step) + 0.5) * step));
  const step = meters / METERS_PER_DEGREE;
  const latitude = middle(at.latitude, step, 90);
  const across = step / Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
  return { latitude, longitude: middle(at.longitude, across, 180) };
}

/** `sentAt` is in milliseconds here, and goes out in whole seconds. */
export function encodeLocation(location: SharedLocation) {
  const bytes = new Uint8Array(BYTES),
    view = new DataView(bytes.buffer);
  const seconds = Math.floor(location.sentAt / 1000);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 0xffffffff)
    throw new Error('Invalid time for a shared position.');
  view.setUint32(9, seconds, true);
  if (location.kind === 'stopped') bytes[0] = STOPPED;
  else {
    const { at, precision, minutes } = location;
    if (
      !inRange(at.latitude, 90) ||
      !inRange(at.longitude, 180) ||
      !(precision in PRECISION_METERS)
    )
      throw new Error('Invalid position.');
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_SHARE_MINUTES)
      throw new Error('Invalid sharing time.');
    const rounded = roundPoint(at, precision);
    bytes[0] = precision;
    view.setUint32(1, toWire(rounded.latitude, 90), true);
    view.setUint32(5, toWire(rounded.longitude, 180), true);
    view.setUint16(13, minutes, true);
  }
  return LOCATION_PREFIX + toText(bytes);
}

/** The bytes behind the text form, which is how a sealed message carries one (D79). */
export function locationBytes(text: string) {
  if (text.length !== LOCATION_PREFIX.length + (BYTES / 3) * 4) return undefined;
  return toBytes(text.slice(LOCATION_PREFIX.length));
}
export const locationText = (bytes: Uint8Array) =>
  bytes.length === BYTES ? LOCATION_PREFIX + toText(bytes) : undefined;

/** Whether this app should take the text as a position and never show it as a message. */
export const isLocationText = (text: string) => text.startsWith(LOCATION_PREFIX);

/** Reads one, or undefined for anything but an exact, whole one. */
export function decodeLocation(text: string): SharedLocation | undefined {
  if (!isLocationText(text) || text.length !== LOCATION_PREFIX.length + (BYTES / 3) * 4) return;
  const bytes = toBytes(text.slice(LOCATION_PREFIX.length));
  if (!bytes) return;
  const view = new DataView(bytes.buffer);
  const latitude = view.getUint32(1, true),
    longitude = view.getUint32(5, true),
    sentAt = view.getUint32(9, true) * 1000,
    minutes = view.getUint16(13, true);
  if (bytes[0] === STOPPED)
    return latitude || longitude || minutes ? undefined : { kind: 'stopped', sentAt };
  if (!(bytes[0] in PRECISION_METERS) || latitude > 180e7 || longitude > 360e7) return;
  return {
    kind: 'position',
    at: { latitude: fromWire(latitude, 90), longitude: fromWire(longitude, 180) },
    precision: bytes[0] as Precision,
    sentAt,
    minutes,
  };
}
