/**
 * The last field test, kept in this browser apart from messages. One is kept: starting another
 * replaces it. Results arrive every few seconds, so they are written at most every ten.
 */
import {
  MAX_FIELD_POINTS,
  metresBetween,
  type FieldPosition,
  type FieldTestRun,
} from '../../packages/agent-core/field-test.ts';

export const FIELD_TEST_KEY = 'reaper-mesh.field-test.v1';
const SAVE_MS = 10000;

const isPlace = (value: unknown): value is FieldPosition =>
  !!value &&
  typeof value === 'object' &&
  Number.isFinite((value as FieldPosition).latitude) &&
  Number.isFinite((value as FieldPosition).longitude);

/** A saved test, or undefined. Damaged results are left out. */
export function readRun(text: string | null): FieldTestRun | undefined {
  try {
    const run = JSON.parse(text ?? 'null') as FieldTestRun | null;
    if (
      !run ||
      typeof run.node !== 'string' ||
      typeof run.name !== 'string' ||
      !Number.isFinite(run.startedAt) ||
      !Array.isArray(run.points) ||
      (run.target !== undefined && !isPlace(run.target))
    )
      return undefined;
    const points = run.points.filter(
      point =>
        !!point &&
        Number.isFinite(point.at) &&
        ['answered', 'lost', 'failed', 'unknown'].includes(point.result) &&
        (point.position === undefined || isPlace(point.position)) &&
        [point.heard, point.reply].every(
          signal =>
            signal === undefined || (Number.isFinite(signal?.rssi) && Number.isFinite(signal?.snr)),
        ),
    );
    return { ...run, points: points.slice(-MAX_FIELD_POINTS) };
  } catch {
    return undefined;
  }
}

/** The other board's place can arrive after the test began. Distances are then worked out again. */
export function withTarget(run: FieldTestRun, target: FieldPosition): FieldTestRun {
  return {
    ...run,
    target,
    points: run.points.map(point =>
      point.position ? { ...point, distance: metresBetween(point.position, target) } : point,
    ),
  };
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export class FieldTestStore {
  /** The newest results are not saved, because browser storage is full or another tab owns it. */
  unsaved = false;
  readonly #store: Store;
  readonly #writable: () => boolean;
  #saved: FieldTestRun | undefined;
  #savedAt = Number.NEGATIVE_INFINITY;

  constructor(store: Store, writable: () => boolean = () => true) {
    this.#store = store;
    this.#writable = writable;
  }
  load() {
    try {
      this.#saved = readRun(this.#store.getItem(FIELD_TEST_KEY));
    } catch {
      this.#saved = undefined;
    }
    return this.#saved;
  }
  /** Cheap to call on every redraw. `force` skips the wait, for a stop or a closing page. */
  save(run: FieldTestRun | undefined, now: number, force = false) {
    if (run === this.#saved || (!force && now - this.#savedAt < SAVE_MS)) return;
    this.#savedAt = now;
    if (!this.#writable()) {
      this.unsaved = !!run;
      return;
    }
    try {
      if (run) this.#store.setItem(FIELD_TEST_KEY, JSON.stringify(run));
      else this.#store.removeItem(FIELD_TEST_KEY);
      this.#saved = run;
      this.unsaved = false;
    } catch {
      this.unsaved = true;
    }
  }
}
