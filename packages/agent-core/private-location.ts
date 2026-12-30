/**
 * Sharing a position with chosen people and private channels only (D76): who gets it, when an update
 * goes out, when it ends, and where others who share with this radio are. It has no network, storage
 * or cryptography of its own. Each app supplies those, so the web portal and the mobile app behave
 * the same.
 *
 * The position comes from the app, not the radio, so it is only shared while an app is open and
 * connected.
 */
import { isChannelPayload } from '../protocol/encrypted-message.ts';
import {
  decodeLocation,
  encodeLocation,
  isLocationText,
  PRECISION_METERS,
  roundPoint,
  type Point,
  type Precision,
  type SharedLocation,
} from '../protocol/private-location.ts';
import { bytesToHex, isPrivateMessage, privateNode } from '../protocol/private-message.ts';
import type { PrivateStore } from './private-store.ts';

/** Someone, or everyone on a private channel. */
export type LocationTarget = Readonly<
  { kind: 'channel'; channel: number } | { kind: 'person'; node: string }
>;
export type Sharing = Readonly<{
  targets: readonly LocationTarget[];
  precision: Precision;
  startedAt: number;
  /** When it ends by itself, or undefined for when the person stops it. */
  until?: number;
}>;
/** Where someone was when they last said so. */
export type SharedPlace = Readonly<{
  node: string;
  position: Point;
  precision: Precision;
  /** When they sent it. */
  at: number;
  /** Sent to this radio alone, rather than to a channel. */
  direct: boolean;
  until?: number;
}>;
export type LocationFix = Point & Readonly<{ at: number; accuracy: number | null }>;

type ReceivedItem = Readonly<{
  device: string;
  origin: string;
  destination?: string;
  channel: number;
  messageId: string;
  payloadHex?: string;
}>;
/** What the app gives for one pass over its connected radio. */
export interface LocationLink {
  /** The connected radio, or undefined. */
  device: string | undefined;
  /** Whether it can take a message right now. */
  readonly canSend: boolean;
  /** This app's own position. Leave out one that is minutes old. */
  fix: LocationFix | undefined;
  /** The least time between two updates, which depends on how long the radio takes to send one. */
  gapMs: number;
  /** The text sealed for them, or undefined while it can't be. Never anything readable. */
  seal(text: string, target: LocationTarget): Uint8Array | undefined;
  send(payload: Uint8Array, destination: string, channel: number): string;
  received: readonly ReceivedItem[];
  /** The text of an encrypted message that opened here, and undefined for any other. */
  read(item: ReceivedItem): string | undefined;
  /**
   * Whether a position that opened can be from who it says. On a channel everyone has the key, so only
   * its signature shows that it isn't another member's (D79).
   */
  genuine(item: ReceivedItem): boolean;
  sent: readonly Readonly<{ id: string; device: string; state: string; destination: string }>[];
  forgetReceived(item: ReceivedItem): void;
  forgetSent(id: string): void;
}

/** What each audience was last sent. */
type Update = { latitude: number; longitude: number; at: number };
type Active = {
  targets: LocationTarget[];
  precision: Precision;
  startedAt: number;
  until?: number;
  updates: Record<string, Update>;
};
type Place = {
  latitude: number;
  longitude: number;
  precision: Precision;
  at: number;
  until?: number;
  /** They stopped. Kept a while so an update that comes late doesn't bring them back. */
  stopped?: true;
};
type Saved = {
  v: 1;
  sharing: Record<string, Active>;
  /** People and channels who still have to hear that it stopped. */
  stops: Record<string, { target: LocationTarget; expires: number }[]>;
  /** The last time stamped on an update from each radio, so none is older than the one before. */
  stamps: Record<string, number>;
  /** Our own updates, by the radio link's message ID, so none is shown as a message. */
  sent: string[];
  /** By radio, sender, and how it came. */
  places: Record<string, Place>;
};

const MINUTE = 60_000;
export const MAX_TARGETS = 4;
export const MIN_MOVE_METERS = 25;
export const MAX_FIX_AGE_MS = 2 * MINUTE;
/** Long range takes about 0.75 s to send one, and everyone in range waits meanwhile. */
export const LONG_RANGE_GAP_MS = 5 * MINUTE;
export const FAST_GAP_MS = MINUTE;
/** Standing still, it is sent again this often, for someone who missed it or came into range. */
export const REPEAT_MS = 10 * MINUTE;
/** An update no newer one replaced is dropped after this, for a sender who went out of range. */
export const KEEP_MS = 24 * 60 * MINUTE;
const MAX_AHEAD_MS = 10 * MINUTE;
const RETRY_MS = 5000;
const MAX_PLACES = 128;
const MAX_SENT = 64;
/** A fix this rough or better, by precision. */
const MAX_ACCURACY = [100, 200, 1000];

const DIRECT = 'direct';
export const targetKey = (target: LocationTarget) =>
  target.kind === 'channel' ? `channel:${target.channel}` : `person:${privateNode(target.node)}`;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const isObject = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value);
const empty = (): Saved => ({ v: 1, sharing: {}, stops: {}, stamps: {}, sent: [], places: {} });

/** Good enough at this size: a flat Earth, true to a few parts in a thousand over a day's walk. */
function metersBetween(a: Point, b: Point) {
  const turn = ((b.longitude - a.longitude + 540) % 360) - 180;
  const x = turn * Math.cos(((a.latitude + b.latitude) * Math.PI) / 360);
  return Math.hypot(x, b.latitude - a.latitude) * 111_320;
}

function validTarget(value: unknown): value is LocationTarget {
  const target = value as LocationTarget;
  if (target?.kind === 'person') return !!privateNode(target.node);
  // Public is never one, because it can't be encrypted.
  return target?.kind === 'channel' && Number.isInteger(target.channel) && target.channel > 0;
}
const validPoint = (row: Point) =>
  Number.isFinite(row?.latitude) &&
  Math.abs(row.latitude) <= 90 &&
  Number.isFinite(row?.longitude) &&
  Math.abs(row.longitude) <= 180;
function valid(value: unknown): value is Saved {
  const saved = value as Saved;
  return (
    saved?.v === 1 &&
    [saved.sharing, saved.stops, saved.stamps, saved.places].every(isObject) &&
    Array.isArray(saved.sent) &&
    Object.values(saved.sharing).every(
      row =>
        Array.isArray(row?.targets) &&
        row.targets.every(validTarget) &&
        row.precision in PRECISION_METERS &&
        Number.isFinite(row.startedAt) &&
        (row.until === undefined || Number.isFinite(row.until)) &&
        isObject(row.updates),
    ) &&
    Object.values(saved.stops).every(
      rows => Array.isArray(rows) && rows.every(row => validTarget(row?.target)),
    ) &&
    Object.values(saved.places).every(row => validPoint(row) && Number.isFinite(row.at))
  );
}

export class PrivateLocations {
  #store: PrivateStore;
  #now: () => number;
  #loaded = false;
  #saved = empty();
  /** Messages already looked at that aren't positions, and ones that are but couldn't be removed. */
  #ordinary = new Set<string>();
  #hidden = new Set<string>();
  #retryAt = 0;
  /** Why nothing goes out although it should. Empty while all is well. */
  problem = '';
  /** Goes up when anything a screen could show changes. */
  revision = 0;

  constructor(store: PrivateStore, now: () => number = Date.now) {
    this.#store = store;
    this.#now = now;
  }

  // ---- Storage ----

  /** Follows the app's lock. Damaged data starts again empty: it holds nothing worth stopping for. */
  #load() {
    if (this.#loaded && !this.#store.unlocked) this.#clear();
    if (this.#loaded || !this.#store.unlocked) return this.#loaded;
    let saved: unknown;
    try {
      saved = this.#store.read('locations');
    } catch {
      // Not readable, so nothing is shared.
    }
    this.#saved = valid(saved) ? saved : empty();
    this.#loaded = true;
    this.revision++;
    return true;
  }
  #clear() {
    this.#loaded = false;
    this.#saved = empty();
    this.#ordinary.clear();
    this.revision++;
  }
  /** Reads everything again, after it was replaced or its protection changed. */
  reload() {
    this.#clear();
    this.#load();
  }
  /** Each change is saved before it counts, so a failed write leaves everything as it was. */
  #edit(edit: (next: Saved) => void) {
    const next = copy(this.#saved);
    edit(next);
    this.#store.write('locations', next);
    this.#saved = next;
    this.revision++;
  }

  // ---- Sharing ----

  /** What is shared from this radio now, or undefined. */
  sharing(device: string | undefined): Sharing | undefined {
    const row = this.#active(device);
    if (!row) return undefined;
    const { targets, precision, startedAt, until } = row;
    return { targets, precision, startedAt, ...(until === undefined ? {} : { until }) };
  }
  #active(device: string | undefined) {
    const me = privateNode(device);
    if (!me || !this.#load()) return undefined;
    const row = this.#saved.sharing[me];
    return row && (row.until === undefined || row.until > this.#now()) ? row : undefined;
  }
  /** When the last update went out from this radio, to anyone. */
  lastSentAt(device: string | undefined) {
    const times = Object.values(this.#active(device)?.updates ?? {}).map(row => row.at);
    return times.length ? Math.max(...times) : undefined;
  }
  /** People and channels who haven't been told yet that it stopped. */
  stopping(device: string | undefined): readonly LocationTarget[] {
    const me = privateNode(device);
    if (!me || !this.#load()) return [];
    return (this.#saved.stops[me] ?? [])
      .filter(row => row.expires > this.#now())
      .map(row => row.target);
  }
  start(
    device: string,
    choice: { targets: readonly LocationTarget[]; precision: Precision; minutes: number },
  ) {
    const me = privateNode(device);
    if (!me || !this.#load()) throw new Error('Unlock the app to share your location.');
    const targets = new Map(choice.targets.map(target => [targetKey(target), target]));
    if (!targets.size) throw new Error('Choose who to share your location with.');
    if (targets.size > MAX_TARGETS)
      throw new Error(`Choose up to ${MAX_TARGETS}. Each one is a separate message on the radio.`);
    if (
      ![...targets.values()].every(validTarget) ||
      targets.has(targetKey({ kind: 'person', node: me }))
    )
      throw new Error('Your location can only be shared with people and private channels.');
    if (!(choice.precision in PRECISION_METERS)) throw new Error('Invalid precision.');
    const now = this.#now();
    this.#edit(next => {
      this.#queueStops(next, me, now, new Set(targets.keys()));
      next.stops[me] = (next.stops[me] ?? []).filter(row => !targets.has(targetKey(row.target)));
      next.sharing[me] = {
        targets: [...targets.values()],
        precision: choice.precision,
        startedAt: now,
        ...(choice.minutes ? { until: now + choice.minutes * MINUTE } : {}),
        updates: {},
      };
    });
    this.problem = '';
    this.#retryAt = 0;
  }
  /** Stops at once. Whoever has a position is told as soon as the radio can send. */
  stop(device: string) {
    const me = privateNode(device);
    if (!me || !this.#load() || !this.#saved.sharing[me]) return;
    this.#edit(next => {
      this.#queueStops(next, me, this.#now(), new Set());
      delete next.sharing[me];
    });
    this.problem = '';
  }
  /** Those who were sent a position that hasn't ended by itself, apart from the ones to keep. */
  #queueStops(next: Saved, me: string, now: number, keep: ReadonlySet<string>) {
    const active = next.sharing[me];
    if (!active) return;
    const held = next.stops[me] ?? [];
    for (const target of active.targets) {
      const key = targetKey(target),
        update = active.updates[key];
      if (!update || keep.has(key) || held.some(row => targetKey(row.target) === key)) continue;
      const expires = Math.min(active.until ?? Infinity, update.at + KEEP_MS);
      if (expires > now) held.push({ target, expires });
    }
    next.stops[me] = held;
  }

  // ---- Others ----

  /** Where each person who shares with this radio last was. One per person, theirs alone first. */
  places(device: string | undefined): readonly SharedPlace[] {
    const me = privateNode(device);
    if (!me || !this.#load()) return [];
    const now = this.#now();
    const found = new Map<string, SharedPlace>();
    for (const [id, row] of Object.entries(this.#saved.places)) {
      const [radio, node, way] = id.split('|');
      if (radio !== me || row.stopped || gone(row, now)) continue;
      const place: SharedPlace = {
        node,
        position: { latitude: row.latitude, longitude: row.longitude },
        precision: row.precision,
        at: row.at,
        direct: way === DIRECT,
        ...(row.until === undefined ? {} : { until: row.until }),
      };
      const other = found.get(node);
      if (!other || (place.direct !== other.direct ? place.direct : place.at > other.at))
        found.set(node, place);
    }
    return [...found.values()];
  }
  /** Drops what someone shared, when they are forgotten here. A newer update brings them back. */
  forget(device: string, node: string) {
    const me = privateNode(device),
      them = privateNode(node);
    if (!me || !them || !this.#load()) return;
    const ids = Object.keys(this.#saved.places).filter(id => id.startsWith(`${me}|${them}|`));
    if (!ids.length) return;
    this.#edit(next => {
      for (const id of ids) next.places[id].stopped = true;
    });
  }

  // ---- The message list ----

  /** Whether a received message is a position, so it isn't shown, counted or announced. */
  isReceived(item: Pick<ReceivedItem, 'device' | 'origin' | 'messageId'>) {
    return this.#hidden.has(itemKey(item));
  }
  isSent(id: string) {
    return this.#load() && this.#saved.sent.includes(id);
  }

  // ---- The radio ----

  /**
   * One pass over a connected radio: takes in positions, then sends at most one message. Run it before
   * messages are read for the screen.
   */
  tick(link: LocationLink) {
    const me = privateNode(link.device);
    if (!me || !this.#load()) return;
    const items = link.received.filter(item => item.device === link.device && item.payloadHex);
    for (const item of items) this.#receive(item, link);
    this.#tidy(me, link);
    this.#sendOne(me, link);
  }
  #receive(item: ReceivedItem, link: LocationLink) {
    const key = itemKey(item);
    if (this.#ordinary.has(key)) return;
    const text = link.read(item);
    // It may open later, once its key is here.
    if (text === undefined) return;
    if (isLocationText(text) && !link.genuine(item)) {
      this.#hidden.add(key);
    } else if (!this.accept(item, text)) {
      this.#ordinary.add(key);
      if (this.#ordinary.size > 2048) this.#ordinary.delete(this.#ordinary.values().next().value!);
      return;
    }
    link.forgetReceived(item);
  }
  /**
   * Takes in an encrypted message that opened to a position. Returns false for any other message, which
   * the app shows as usual. Only for text that came encrypted: anyone could have written it otherwise.
   */
  accept(item: ReceivedItem, text: string) {
    if (!isLocationText(text)) return false;
    this.#hidden.add(itemKey(item));
    const me = privateNode(item.device),
      them = privateNode(item.origin);
    const location = decodeLocation(text);
    if (location && me && them && them !== me && this.#load())
      this.#take(
        `${me}|${them}|${isPrivateMessage(item.payloadHex) ? DIRECT : item.channel}`,
        location,
      );
    return true;
  }
  #take(id: string, location: SharedLocation) {
    const now = this.#now();
    const held = this.#saved.places[id];
    // A sender whose clock is ahead would otherwise look fresh for as long as it is wrong.
    const at = location.sentAt > now + MAX_AHEAD_MS ? now : location.sentAt;
    if (held && at <= held.at) return;
    const row: Place =
      location.kind === 'stopped'
        ? { latitude: 0, longitude: 0, precision: 0, at, stopped: true }
        : {
            ...location.at,
            precision: location.precision,
            at,
            ...(location.minutes ? { until: at + location.minutes * MINUTE } : {}),
          };
    if (gone(row, now)) return;
    this.#edit(next => {
      next.places[id] = row;
      const oldest = Object.entries(next.places).sort(([, a], [, b]) => a.at - b.at);
      for (const [old] of oldest.slice(0, Math.max(0, oldest.length - MAX_PLACES)))
        delete next.places[old];
    });
  }
  /** Drops what has ended, and our own updates once the radio is done with them. */
  #tidy(me: string, link: LocationLink) {
    const now = this.#now();
    for (const row of link.sent)
      if (row.device === link.device && this.isSent(row.id) && !inHand(row))
        link.forgetSent(row.id);
    const { places, sharing, stops } = this.#saved;
    const ended = sharing[me] && !this.#active(me);
    if (
      !ended &&
      !Object.values(places).some(row => gone(row, now)) &&
      !stops[me]?.some(row => row.expires <= now)
    )
      return;
    this.#edit(next => {
      // Its end was sent with every update, so everyone drops it at the same time without being told.
      if (ended) delete next.sharing[me];
      next.stops[me] = (next.stops[me] ?? []).filter(row => row.expires > now);
      for (const [id, row] of Object.entries(next.places))
        if (gone(row, now)) delete next.places[id];
    });
  }

  #sendOne(me: string, link: LocationLink) {
    const now = this.#now();
    if (!link.canSend || (this.#retryAt > now && this.#retryAt - now <= RETRY_MS)) return;
    // One at a time, so a few updates never fill the radio's queue ahead of someone's message.
    if (link.sent.some(row => row.device === link.device && this.isSent(row.id) && inHand(row)))
      return;
    try {
      for (const { target } of this.#saved.stops[me] ?? [])
        if (this.#send(me, link, target, sentAt => ({ kind: 'stopped', sentAt }))) return;
      const active = this.#active(me);
      if (!active) return;
      const at = this.#position(active, link.fix, now);
      if (!at) return;
      let blocked = 0;
      for (const target of active.targets) {
        if (!due(active, target, at, now, link.gapMs)) continue;
        const minutes = active.until ? Math.max(1, Math.ceil((active.until - now) / MINUTE)) : 0;
        const { precision } = active;
        const make = (sentAt: number): SharedLocation => ({
          kind: 'position',
          at,
          precision,
          sentAt,
          minutes,
        });
        if (this.#send(me, link, target, make, at)) return;
        blocked++;
      }
      this.problem = blocked ? "It can't be encrypted for everyone you chose right now." : '';
    } catch (error) {
      this.problem = error instanceof Error ? error.message : String(error);
      this.#retryAt = now + RETRY_MS;
    }
  }
  /** Where this app is, rounded, or undefined when it doesn't know well enough. */
  #position(active: Active, fix: LocationFix | undefined, now: number): Point | undefined {
    if (!fix || Math.abs(now - fix.at) > MAX_FIX_AGE_MS) {
      this.problem = 'Waiting for this device to find its location.';
      return undefined;
    }
    if (fix.accuracy !== null && fix.accuracy > MAX_ACCURACY[active.precision]) {
      this.problem = 'The location is too rough to share. Try with a clear view of the sky.';
      return undefined;
    }
    return roundPoint({ latitude: fix.latitude, longitude: fix.longitude }, active.precision);
  }
  /** Returns false when it can't be encrypted for them now. It never goes out readable. */
  #send(
    me: string,
    link: LocationLink,
    target: LocationTarget,
    make: (sentAt: number) => SharedLocation,
    at?: Point,
  ) {
    const now = this.#now();
    const stamp = Math.max(Math.floor(now / 1000), (this.#saved.stamps[me] ?? 0) + 1);
    // A clock that was wrong and set back must not date updates hours ahead for good.
    const seconds = stamp * 1000 > now + MAX_AHEAD_MS ? Math.floor(now / 1000) : stamp;
    const payload = link.seal(encodeLocation(make(seconds * 1000)), target);
    if (!payload) return false;
    const channel = target.kind === 'channel' ? target.channel : 0;
    if (
      target.kind === 'channel'
        ? !isChannelPayload(payload, channel)
        : !isPrivateMessage(bytesToHex(payload))
    )
      throw new Error('A position is never sent without encryption.');
    const destination = target.kind === 'channel' ? 'broadcast' : target.node;
    const id = link.send(payload, destination, channel);
    this.#edit(next => {
      next.stamps[me] = seconds;
      next.sent = [...next.sent, id].slice(-MAX_SENT);
      const key = targetKey(target);
      if (at) next.sharing[me].updates[key] = { ...at, at: now };
      else next.stops[me] = next.stops[me].filter(row => targetKey(row.target) !== key);
    });
    this.problem = '';
    return true;
  }
}

const itemKey = (item: Pick<ReceivedItem, 'device' | 'origin' | 'messageId'>) =>
  `${item.device}|${item.origin}|${item.messageId}`;
const gone = (row: Place, now: number) =>
  now - row.at > KEEP_MS || (row.until !== undefined && row.until <= now);
/** Still with the radio. Nobody answers a broadcast, so that one is done once it is sent. */
const inHand = (row: Readonly<{ state: string; destination: string }>) =>
  row.state === 'receiving' ||
  row.state === 'queued' ||
  (row.state === 'transmitted' && row.destination !== 'broadcast');
/** Whether someone's next update is due: at once the first time, then on moving, then now and again. */
function due(active: Active, target: LocationTarget, at: Point, now: number, gapMs: number) {
  const last = active.updates[targetKey(target)];
  // A last one in the future means the clock was set back, so there is nothing to wait for.
  if (!last || last.at > now) return true;
  if (now - last.at >= REPEAT_MS) return true;
  if (now - last.at < gapMs) return false;
  return active.precision
    ? last.latitude !== at.latitude || last.longitude !== at.longitude
    : metersBetween(last, at) >= MIN_MOVE_METERS;
}
