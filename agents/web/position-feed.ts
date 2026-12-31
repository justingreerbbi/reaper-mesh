/**
 * Following this browser's location, within what the firmware allows. It has no GPS source, so the
 * browser's position is saved to the device as its fixed position, which it then announces.
 *
 * Every position change restarts the device's beacon timer (one full interval plus up to 10%
 * jitter). Updating more often than that would mean a beacon never goes out, so updates wait until
 * the current timer must have fired. They only happen after real movement, as each one is also a
 * flash write on the device. Same rules as the mobile app's phone position.
 */
import type { Config } from '../../packages/agent-core/sync.ts';
import { distanceMeters, fromWire, type LngLat } from './geo.ts';
import type { ConfigModel } from './model.ts';
import type { Precision } from '../../packages/protocol/private-location.ts';
import { announced, writableConfig } from './settings-draft.ts';

export const MIN_MOVE_METERS = 25;
export const MAX_FIX_AGE_MS = 120000;
/** A fix worse than this could put the device somewhere it isn't. */
export const MAX_ACCURACY_METERS = 100;
const BEACON_MARGIN_MS = 5000;
const DEFAULT_BEACON_SECONDS = 300;

export const POSITION_SENT_KEY = 'reaper-mesh.browser-position.v1';

export type Fix = Readonly<{ lngLat: LngLat; at: number }>;
type Saved = Readonly<{ source: number; share: boolean; latitude: number; longitude: number }>;

/** Whether this fix should be written to the device now. */
export function shouldSendPosition(input: {
  fix?: Fix;
  now: number;
  lastSentAt: number;
  saved?: Saved;
  intervalSeconds?: number;
}) {
  const { fix, now, lastSentAt, saved, intervalSeconds } = input;
  if (!fix || now - fix.at > MAX_FIX_AGE_MS) return false;
  // Not following yet, so this first write is what turns following on.
  if (saved?.source !== 1 || !saved.share) return true;
  const at: LngLat = [fromWire(saved.longitude, 180), fromWire(saved.latitude, 90)];
  if (distanceMeters(at, fix.lngLat) < MIN_MOVE_METERS) return false;
  const wait = (intervalSeconds ?? DEFAULT_BEACON_SECONDS) * 1100 + BEACON_MARGIN_MS;
  // A last send in the future means the clock was set back, so there is nothing to wait out.
  return now < lastSentAt || now - lastSentAt >= wait;
}

// ---- Which boards follow this browser ----

/**
 * The boards chosen to follow this browser, by device ID. The choice is made on one board's General
 * page and belongs to that board alone: a position is never written to a board that isn't listed
 * here, because that would broadcast this browser's location from a board nobody chose it for.
 */
export const FOLLOW_KEY = 'reaper-mesh.position-follow.v1';
const FOLLOW_LIMIT = 16;
type FollowStore = Pick<Storage, 'getItem' | 'setItem'>;

/** Unreadable or damaged storage means no board is followed. */
export const followedDevices = (store: Pick<Storage, 'getItem'>) => readList(store, FOLLOW_KEY);
function readList(store: Pick<Storage, 'getItem'>, key: string): string[] {
  try {
    const saved: unknown = JSON.parse(store.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
}
/** Whether this board was chosen to follow this browser. No device, or no stored choice, is no. */
export function followsBrowser(store: Pick<Storage, 'getItem'>, device: string | undefined) {
  return !!device && followedDevices(store).includes(device);
}
/**
 * Chosen boards that haven't been seen sharing yet. Only these may have sharing turned on. Any other
 * board that isn't sharing had it turned off somewhere else, and off wins.
 */
export const STARTING_KEY = 'reaper-mesh.position-starting.v1';
export const STOPPED_FOLLOWING =
  "Location sharing was turned off on this device, so this browser stopped updating it. To start again, choose This browser in the device's Position settings.";
function setStarting(store: FollowStore, device: string, starting: boolean) {
  const devices = readList(store, STARTING_KEY);
  if (devices.includes(device) === starting) return;
  const others = devices.filter(item => item !== device);
  store.setItem(
    STARTING_KEY,
    JSON.stringify((starting ? [...others, device] : others).slice(-FOLLOW_LIMIT)),
  );
}
export function setFollowsBrowser(store: FollowStore, device: string, follows: boolean) {
  setStarting(store, device, follows);
  const devices = followedDevices(store);
  if (devices.includes(device) === follows) return;
  const others = devices.filter(item => item !== device);
  store.setItem(
    FOLLOW_KEY,
    JSON.stringify((follows ? [...others, device] : others).slice(-FOLLOW_LIMIT)),
  );
}

// ---- How exact an announced position is ----

/** By device ID. Anyone in range can read an announced position, so it starts out rough (D83). */
export const PRECISION_KEY = 'reaper-mesh.position-exact.v1';
export const DEFAULT_OPEN_PRECISION: Precision = 2;
function precisions(store: Pick<Storage, 'getItem'>): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(store.getItem(PRECISION_KEY) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...saved } : {};
  } catch {
    return {};
  }
}
/** A board that was already sharing before there was a choice goes on as it was. */
export function openPrecision(
  store: Pick<Storage, 'getItem'>,
  device: string | undefined,
  saved: Pick<Saved, 'share'> | undefined,
): Precision {
  const chosen = device ? precisions(store)[device] : undefined;
  if (chosen === 0 || chosen === 1 || chosen === 2) return chosen;
  return saved?.share ? 0 : DEFAULT_OPEN_PRECISION;
}
export function setOpenPrecision(store: FollowStore, device: string, precision: Precision) {
  const { [device]: _, ...others } = precisions(store);
  const rows = [...Object.entries(others), [device, precision] as const].slice(-FOLLOW_LIMIT);
  store.setItem(PRECISION_KEY, JSON.stringify(Object.fromEntries(rows)));
}

/**
 * Stops following a board whose sharing was turned off somewhere else, such as in the phone app.
 * Returns true when it did, so the person can be told. Call it before `followUpdate`.
 */
export function stoppedElsewhere(model: ConfigModel, store: FollowStore) {
  const { connection } = model.adapter;
  const { sync } = connection;
  const { device } = connection;
  const saved = sync.config?.position;
  if (sync.state !== 'ready' || !device || !saved || !followsBrowser(store, device)) return false;
  if (saved.source === 1 && saved.share) {
    setStarting(store, device, false);
    return false;
  }
  if (readList(store, STARTING_KEY).includes(device)) return false;
  setFollowsBrowser(store, device, false);
  return true;
}

/**
 * The settings that move the connected board to this fix, or nothing when it isn't following this
 * browser or the rules don't allow a write now. Sharing is turned on with the position, which is
 * why the board's own stored choice is checked here and not left to the caller.
 */
export function followUpdate(input: {
  model: ConfigModel;
  store: Pick<Storage, 'getItem'>;
  fix?: Fix;
  now: number;
  lastSentAt: number;
}): Config | undefined {
  const { model, store, fix, now, lastSentAt } = input;
  const { connection } = model.adapter;
  const { sync } = connection;
  if (
    sync.state !== 'ready' ||
    !sync.config ||
    // A repeater never announces where it is.
    sync.config.repeater ||
    !followsBrowser(store, connection.device) ||
    // A position being edited on General is about to replace whatever is written here.
    model.changed.includes('position') ||
    connection.writeBlockReason ||
    !connection.supportsPosition ||
    model.pending ||
    // The re-sync after a save would interrupt an upload, and a change cancels discovery.
    connection.messaging.history.some(m => m.state === 'receiving') ||
    connection.discovery.last?.state === 'collecting'
  )
    return undefined;
  const saved = sync.config.position;
  const position = fix && {
    share: true,
    source: 1 as const,
    ...announced(
      { latitude: fix.lngLat[1], longitude: fix.lngLat[0] },
      openPrecision(store, connection.device, saved),
    ),
  };
  if (
    !position ||
    !shouldSendPosition({
      // Moving within the same rounded place tells others nothing new.
      fix: {
        lngLat: [fromWire(position.longitude, 180), fromWire(position.latitude, 90)],
        at: fix.at,
      },
      now,
      lastSentAt,
      saved,
      intervalSeconds: sync.config.discovery?.interval,
    })
  )
    return undefined;
  return { ...writableConfig(connection), position };
}
