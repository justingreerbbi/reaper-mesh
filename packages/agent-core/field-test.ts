import type { Signal } from '../protocol/link-test.ts';
import type { RadioPreset, TxLevel } from '../protocol/radio-config.ts';
import type { Connection } from './connection.ts';
import { workingRadio } from './repeater.ts';

export type FieldPosition = Readonly<{
  latitude: number;
  longitude: number;
  /** Metres, as the location source reports it. */
  accuracy?: number;
}>;
export type FieldTestPoint = Readonly<{
  /** Wall clock, milliseconds since 1970. */
  at: number;
  /** `answered` and `lost` measure the link. `failed` means this board never sent the test. */
  result: 'answered' | 'lost' | 'failed' | 'unknown';
  reason?: string;
  roundTripMs?: number;
  heard?: Signal;
  reply?: Signal;
  position?: FieldPosition;
  /** Metres from the target, when both places are known. */
  distance?: number;
  preset?: RadioPreset;
  level?: TxLevel;
  boost?: boolean;
}>;
export type FieldTestRun = Readonly<{
  node: string;
  name: string;
  target?: FieldPosition;
  startedAt: number;
  points: readonly FieldTestPoint[];
}>;
export const MAX_FIELD_POINTS = 5000;
const RETRY_MS = 3000;
/** Longer pauses than this between tests come from a board's airtime limit, usually Boost. */
const SLOW_MS = 10000;

/** Great-circle distance in metres. */
export function metresBetween(a: FieldPosition, b: FieldPosition) {
  const rad = Math.PI / 180,
    dLat = (b.latitude - a.latitude) * rad,
    dLon = (b.longitude - a.longitude) * rad,
    h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type FieldTestSummary = Readonly<{
  answered: number;
  lost: number;
  /** Tests that say nothing about the link: not sent, or the outcome was not read. */
  unmeasured: number;
  /** 0 to 1, over answered and lost tests only. Undefined before the first of those. */
  rate?: number;
  /** The same over the last ten. */
  recentRate?: number;
  /** Metres at the farthest answered test. */
  farthest?: number;
}>;
export function summarizeFieldTest(points: readonly FieldTestPoint[]): FieldTestSummary {
  const measured = points.filter(p => p.result === 'answered' || p.result === 'lost'),
    count = (list: readonly FieldTestPoint[]) => list.filter(p => p.result === 'answered').length,
    recent = measured.slice(-10);
  let farthest: number | undefined;
  for (const point of measured)
    if (point.result === 'answered' && point.distance !== undefined)
      farthest = Math.max(farthest ?? 0, point.distance);
  return Object.freeze({
    answered: count(measured),
    lost: measured.length - count(measured),
    unmeasured: points.length - measured.length,
    ...(measured.length
      ? { rate: count(measured) / measured.length, recentRate: count(recent) / recent.length }
      : {}),
    ...(farthest !== undefined ? { farthest } : {}),
  });
}

/** One row per test. Names come from the air, so a cell can never start a spreadsheet formula. */
export function fieldTestCsv(run: FieldTestRun) {
  const cell = (value: string | number | boolean | undefined) => {
    if (value === undefined) return '';
    if (typeof value !== 'string') return String(value);
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const header =
    'time,node,name,result,reason,latitude,longitude,accuracy_m,distance_m,round_trip_ms,' +
    'heard_rssi_dbm,heard_snr_db,reply_rssi_dbm,reply_snr_db,preset,power,boost';
  const rows = run.points.map(p =>
    [
      new Date(p.at).toISOString(),
      run.node,
      run.name,
      p.result,
      p.reason,
      p.position?.latitude,
      p.position?.longitude,
      p.position?.accuracy,
      p.distance === undefined ? undefined : Math.round(p.distance),
      p.roundTripMs,
      p.heard?.rssi,
      p.heard?.snr,
      p.reply?.rssi,
      p.reply?.snr,
      p.preset,
      p.level,
      p.boost,
    ]
      .map(cell)
      .join(','),
  );
  return [header, ...rows].join('\r\n') + '\r\n';
}

/**
 * Repeats link tests against one node until stopped, noting where each was sent from. The board
 * sets the pace. While the board is away the run waits, then carries on by itself.
 */
export class FieldTest {
  run: FieldTestRun | undefined;
  running = false;
  /** Why no test is being sent, for the screen. Undefined while tests are going out. */
  waitingFor: string | undefined;
  /**
   * Set when an airtime limit keeps tests this many milliseconds apart. The other board does not
   * answer sooner, so the same pause is kept after a lost test: its silence says nothing about range.
   */
  slowMs: number | undefined;
  #sent:
    | (Pick<FieldTestPoint, 'at' | 'position' | 'preset' | 'level' | 'boost'> & {
        id: string;
        sentAt: number;
      })
    | undefined;
  #retryAt = 0;
  #detail = false;

  /** `repeater` asks the way only a repeater answers, which works even after it restarted. */
  start(node: string, name: string, wallTime: number, target?: FieldPosition, repeater = false) {
    if (this.running) throw new Error('A field test is already running');
    this.run = Object.freeze({
      node,
      name,
      startedAt: wallTime,
      points: Object.freeze([]),
      ...(target ? { target } : {}),
    });
    this.running = true;
    this.#detail = repeater;
    this.waitingFor = undefined;
    this.slowMs = undefined;
    this.#sent = undefined;
    this.#retryAt = 0;
  }
  /** Keeps the results. A test already on the air is dropped. */
  stop() {
    this.running = false;
    this.waitingFor = undefined;
    this.#sent = undefined;
  }
  /** Call often, after `connection.tick`. Returns true when `run` gained a point. */
  tick(
    connection: Pick<
      Connection,
      'linkTests' | 'startLinkTest' | 'supportsLinkTests' | 'writeBlockReason' | 'sync'
    >,
    now: number,
    wallTime: number,
    position?: FieldPosition,
  ) {
    if (!this.running || !this.run) return false;
    const tests = connection.linkTests;
    let added = false;
    if (this.#sent) {
      if (tests.last?.id === this.#sent.id && tests.active) return false;
      const { id, sentAt, ...sent } = this.#sent,
        last = tests.last?.id === id ? tests.last : undefined;
      this.#sent = undefined;
      if (last?.state === 'rejected') {
        // Refused before sending, so it is not a result.
        this.waitingFor = last.reason ?? 'rejected';
        this.#retryAt = now + Math.max(last.waitMs, RETRY_MS);
      } else {
        if (last?.state === 'answered')
          this.slowMs = last.waitMs > SLOW_MS ? last.waitMs : undefined;
        else if (this.slowMs) this.#retryAt = Math.max(now, sentAt + this.slowMs + 1000);
        this.#add({
          ...sent,
          result: (last?.state ?? 'unknown') as FieldTestPoint['result'],
          ...(last?.reason ? { reason: last.reason } : {}),
          ...(last?.roundTripMs !== undefined ? { roundTripMs: last.roundTripMs } : {}),
          ...(last?.heard ? { heard: last.heard } : {}),
          ...(last?.reply ? { reply: last.reply } : {}),
        });
        added = true;
      }
    }
    if (connection.sync.state !== 'ready') {
      this.waitingFor = 'link';
      return added;
    }
    if (!connection.supportsLinkTests || connection.writeBlockReason) {
      this.waitingFor = 'firmware';
      return added;
    }
    if (now < this.#retryAt || tests.active || tests.waitMs(now)) return added;
    const radio = workingRadio(connection.sync.config);
    if (radio && radio.mode !== 'mesh') {
      this.waitingFor = 'mesh-mode';
      return added;
    }
    const id = connection.startLinkTest(this.run.node, now, this.#detail);
    this.waitingFor = undefined;
    this.#sent = {
      id,
      sentAt: now,
      at: wallTime,
      ...(position ? { position } : {}),
      ...(radio ? { preset: radio.preset, level: radio.level, boost: radio.boost } : {}),
    };
    return added;
  }
  #add(point: FieldTestPoint) {
    const run = this.run!,
      distance =
        point.position && run.target ? metresBetween(point.position, run.target) : undefined;
    this.run = Object.freeze({
      ...run,
      points: Object.freeze([
        ...run.points.slice(-(MAX_FIELD_POINTS - 1)),
        Object.freeze({ ...point, ...(distance !== undefined ? { distance } : {}) }),
      ]),
    });
  }
}
