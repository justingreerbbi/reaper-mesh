/**
 * This browser's recorded track, kept in local storage like the rest of the portal's data. A long
 * track is stored in chunks, so each new point rewrites only the last chunk rather than the whole
 * track. One track is kept at a time: starting a new one replaces it. Same rules as the mobile
 * app's TrackStore.
 */
import { distanceMeters } from './geo.ts';
import { thinTrack, TRACK_ACCURACY_M, trackLength, type TrackPoint } from './trail.ts';

export const TRACK_KEY = 'reaper-mesh.track.v1';
const CHUNK = 500;
/** A fix this much older than the track's start was cached from before it. */
const STALE_START_MS = 5000;
/** A fix this close to the last point, this soon after it, adds nothing to the track. */
const STEP_M = 5;
const STILL_MS = 30 * 1000;
/** About 1.5 MB, which leaves room in browser storage for messages and settings. */
export const MAX_TRACK_POINTS = 20000;
/** A clock this far behind the track was set back, rather than a fix arriving out of order. */
const CLOCK_BACK_MS = 5000;
const chunkKey = (index: number) => `${TRACK_KEY}.${index}`;

type Meta = {
  version: 1;
  recording: boolean;
  startedAt: number;
  stoppedAt: number;
  chunks: number;
};
const EMPTY: Meta = { version: 1, recording: false, startedAt: 0, stoppedAt: 0, chunks: 0 };

export type RawFix = Readonly<{
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  altitude?: number | null;
  time: number;
}>;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function validPoint(value: unknown): value is TrackPoint {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    (value[2] === null || Number.isFinite(value[2])) &&
    Number.isFinite(value[3])
  );
}

export class TrackStore {
  #store: Store;
  #writable: () => boolean;
  #meta: Meta = { ...EMPTY };
  #points: TrackPoint[] = [];
  #length = 0;
  /** Added to fix times once the computer's clock has gone back, so the track keeps moving on. */
  #shift = 0;
  /** The latest points are only in memory, because browser storage refused them. */
  unsaved = false;
  revision = 0;

  constructor(store: Store, writable: () => boolean = () => true) {
    this.#store = store;
    this.#writable = writable;
    this.#load();
  }
  /** Reads the track again, after the app was unlocked. One being recorded is newer than the saved one. */
  reload() {
    if (this.#meta.recording || this.#points.length) return;
    this.#load();
    this.revision++;
  }
  #load() {
    const store = this.#store;
    try {
      const meta = JSON.parse(store.getItem(TRACK_KEY) ?? 'null') as Meta | null;
      if (!meta || meta.version !== 1) return;
      const points: TrackPoint[] = [];
      for (let i = 0; i < meta.chunks; i++) {
        const saved = store.getItem(chunkKey(i));
        // A damaged count could be enormous; the chunks themselves say where the track ends.
        if (saved === null) break;
        const chunk = JSON.parse(saved);
        if (Array.isArray(chunk)) points.push(...chunk.filter(validPoint));
      }
      // A track left recording when the page closed has stopped; its points so far are kept.
      this.#meta = meta.recording
        ? { ...meta, recording: false, stoppedAt: points.at(-1)?.[3] ?? meta.startedAt }
        : meta;
      this.#points = points;
      this.#length = trackLength(points);
      // One recorded before there was a limit can hold all the storage there is.
      if (points.length > MAX_TRACK_POINTS) this.#thin();
    } catch {
      // A damaged track starts empty rather than failing.
    }
  }

  get recording() {
    return this.#meta.recording;
  }
  get startedAt() {
    return this.#meta.startedAt;
  }
  /** When recording stopped, or for one still going, the latest point. */
  get endedAt() {
    return this.#meta.recording
      ? (this.#points.at(-1)?.[3] ?? this.#meta.startedAt)
      : this.#meta.stoppedAt;
  }
  get points(): readonly TrackPoint[] {
    return this.#points;
  }
  /** Metres along the track, leaving out breaks in recording. */
  get length() {
    return this.#length;
  }

  /** Starts a new track, replacing the last. */
  start(now = Date.now()) {
    this.#removeChunks();
    this.#points = [];
    this.#length = 0;
    this.#shift = 0;
    this.unsaved = false;
    this.#meta = { version: 1, recording: true, startedAt: now, stoppedAt: 0, chunks: 0 };
    this.#save();
  }

  stop(now = Date.now()) {
    if (!this.#meta.recording) return;
    this.#meta = {
      ...this.#meta,
      recording: false,
      stoppedAt: Math.max(now + this.#shift, this.endedAt),
    };
    this.#save();
  }

  clear() {
    this.#removeChunks();
    this.#points = [];
    this.#length = 0;
    this.unsaved = false;
    this.#meta = { ...EMPTY };
    this.#remove(TRACK_KEY);
    this.revision++;
  }

  /**
   * Adds fixes. Drops rough ones, any not newer than the last point, and repeats of a place this
   * computer hasn't left. Returns how many it kept.
   */
  append(raw: readonly RawFix[], now = Date.now()) {
    if (!this.#meta.recording) return 0;
    const reached = this.#points.at(-1)?.[3] ?? this.#meta.startedAt;
    if (now + this.#shift < reached - CLOCK_BACK_MS) this.#shift = reached - now + 1;
    const before = this.#points.length;
    for (const fix of raw) {
      if (!Number.isFinite(fix?.latitude) || !Number.isFinite(fix.longitude) || !(fix.time > 0))
        continue;
      if (fix.accuracy != null && (fix.accuracy < 0 || fix.accuracy > TRACK_ACCURACY_M)) continue;
      // A location source can hand over its last known position first, from somewhere else.
      const time = fix.time + this.#shift;
      if (time < this.#meta.startedAt - STALE_START_MS) continue;
      const last = this.#points.at(-1);
      if (last && time <= last[3]) continue;
      if (
        last &&
        time - last[3] < STILL_MS &&
        distanceMeters([last[0], last[1]], [fix.longitude, fix.latitude]) < STEP_M
      )
        continue;
      this.#points.push([
        fix.longitude,
        fix.latitude,
        typeof fix.altitude === 'number' && Number.isFinite(fix.altitude) ? fix.altitude : null,
        time,
      ]);
    }
    const added = this.#points.length - before;
    if (!added) return 0;
    if (this.#points.length > MAX_TRACK_POINTS) {
      this.#thin();
      return added;
    }
    this.#length = trackLength(this.#points);
    // Rewrites only the chunks the new points landed in, or everything once storage has refused some.
    this.#write(this.unsaved ? 0 : Math.floor(before / CHUNK));
    return added;
  }

  /** Halves the detail of a very long track, so recording can go on within its share of storage. */
  #thin() {
    this.#removeChunks();
    this.#points = thinTrack(this.#points);
    this.#length = trackLength(this.#points);
    this.#write(0);
  }
  #write(first: number) {
    this.unsaved = false;
    const chunks = Math.ceil(this.#points.length / CHUNK);
    for (let i = first; i < chunks; i++)
      this.#set(chunkKey(i), this.#points.slice(i * CHUNK, (i + 1) * CHUNK));
    this.#meta = { ...this.#meta, chunks };
    this.#save();
  }

  #removeChunks() {
    for (let i = 0; i < this.#meta.chunks; i++) this.#remove(chunkKey(i));
  }
  #save() {
    this.#set(TRACK_KEY, this.#meta);
    this.revision++;
  }
  #set(key: string, value: unknown) {
    if (!this.#writable()) return;
    try {
      this.#store.setItem(key, JSON.stringify(value));
    } catch {
      this.unsaved = true; // Still kept until the page closes, and the track panel says so.
    }
  }
  #remove(key: string) {
    if (!this.#writable()) return;
    try {
      this.#store.removeItem(key);
    } catch {
      // Nothing more to do.
    }
  }
}
