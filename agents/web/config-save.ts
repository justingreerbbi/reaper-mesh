// Saving device settings and settling the commands that carry them. No DOM, so tests can drive it.
import type { Config } from '../../packages/agent-core/sync.ts';
import type { ConfigModel } from './model.ts';
import { setFollowsBrowser, setOpenPrecision } from './position-feed.ts';

/** The device may hold the change even though the save did not finish. */
export class UncertainSave extends Error {}

export type SaveOutcome = 'committed' | 'conflict' | 'rejected' | 'unknown';

const waiting = new Map<string, (outcome: SaveOutcome) => void>();
const refreshing = new Set<{
  model: ConfigModel;
  resolve: () => void;
  reject: (error: Error) => void;
}>();
const queried = new Set<string>();

/**
 * Saves settings, and resolves with what the device did once the outcome is known. A receipt starts
 * a re-sync but doesn't carry the new settings, so this also waits for them: whatever runs next, such
 * as publishing a channel's key status, sees what the device now holds.
 */
export async function saveConfig(model: ConfigModel, config: Config) {
  const outcome = await saveOutcome(model.adapter.configure(config));
  if (outcome === 'committed' || outcome === 'conflict')
    await new Promise<void>((resolve, reject) => refreshing.add({ model, resolve, reject }));
  return outcome;
}

/**
 * Resolves with what the device did with a save already sent. Whoever waits here reports the
 * outcome, so it isn't also shown as a general error.
 */
export function saveOutcome(id: string) {
  return new Promise<SaveOutcome>(resolve => waiting.set(id, resolve));
}

/**
 * Saves the General page's draft. Whether a board follows this browser's location is this browser's
 * choice for that board alone, kept here and not on the device. Saving any other position choice
 * stops following at once; following starts only when the device has taken the save, so a refused
 * or lost save never leaves the portal writing positions to it.
 */
export function saveDraft(model: ConfigModel, store: Pick<Storage, 'getItem' | 'setItem'>) {
  const { device } = model.adapter.connection;
  const { choice, share, precision } = model.draft.position ?? {};
  const id = model.save();
  if (device && choice && choice !== 'browser') setFollowsBrowser(store, device, false);
  return saveOutcome(id).then(outcome => {
    if (device && choice === 'browser' && outcome === 'committed')
      setFollowsBrowser(store, device, true);
    if (
      device &&
      precision !== undefined &&
      (choice === 'browser' || (choice === 'fixed' && share)) &&
      outcome === 'committed'
    )
      setOpenPrecision(store, device, precision);
    return outcome;
  });
}

export const settledMessage = {
  conflict: 'The device settings changed before your save arrived. The latest settings are shown.',
  rejected: 'The device rejected the settings change. Nothing was changed.',
  unknown:
    'A settings change may not have applied before the device restarted. The settings shown are what the device reports.',
};
export const LINK_LOST_MESSAGE =
  "The link dropped before the device confirmed the save. It's checked when the device reconnects.";

/** Whether two configurations hold the same settings, whatever order their fields are in. */
export function sameConfig(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(key =>
    sameConfig(left[key], right[key]),
  );
}

/**
 * Releases settled configuration commands so the agent's bounded history never fills up.
 * A command with an unknown outcome is queried once per connection (never resent). It is
 * released once its result arrives, or once the device has rebooted and its receipt is gone;
 * the device snapshot already shows what actually applied.
 */
export function settleCommands(
  model: ConfigModel,
  ready: boolean,
  report: (message: string) => void,
  /** Told how a save ended when nobody was still waiting for it. Returns true if it said so. */
  late: (outcome: SaveOutcome) => boolean = () => false,
) {
  const { connection } = model.adapter;
  const finish = (id: string, outcome: SaveOutcome, message?: string) => {
    const wait = waiting.get(id);
    waiting.delete(id);
    if (wait) wait(outcome);
    else if (!late(outcome) && message) report(message);
  };
  for (const entry of model.history) {
    const { outcome, result } = connection.commands.status(entry.id);
    if (outcome === 'pending') continue;
    if (outcome !== 'unknown' || result) {
      model.forget(entry.id);
      finish(entry.id, outcome, outcome === 'committed' ? undefined : settledMessage[outcome]);
      continue;
    }
    if (!ready) {
      // Nobody should wait on a lost link. The command stays, to be queried on reconnecting.
      const wait = waiting.get(entry.id);
      waiting.delete(entry.id);
      wait?.('unknown');
      continue;
    }
    const attempt = `${entry.id}:${connection.sync.session}`;
    if (queried.has(attempt)) continue;
    queried.add(attempt);
    try {
      const sent = connection.commands.history.find(row => row.command.id === entry.id);
      if (!model.adapter.recover(entry.id)) {
        // The receipt went with the restart, but the settings themselves say whether it applied.
        const applied = !!sent && sameConfig(sent.command.config, connection.sync.config);
        model.forget(entry.id);
        if (applied) finish(entry.id, 'committed');
        else finish(entry.id, 'unknown', settledMessage.unknown);
      }
    } catch {
      // Another device, or firmware without result queries: keep it for the original device.
    }
  }
  for (const wait of refreshing) {
    if (wait.model !== model || (!ready && model.adapter.active)) continue;
    refreshing.delete(wait);
    if (ready) wait.resolve();
    else
      wait.reject(
        new UncertainSave('The device disconnected before its settings could be refreshed.'),
      );
  }
  if (!ready) return;
  // One read-only message query per pass, so recovery can't flood the link. It never resends.
  for (const entry of connection.messaging.history) {
    const attempt = `${entry.id}:${connection.sync.session}`;
    if (entry.state !== 'unknown' || entry.device !== connection.device || queried.has(attempt))
      continue;
    queried.add(attempt);
    try {
      model.adapter.recoverMessage(entry.id);
    } catch {
      // Stays unknown, which the thread shows.
    }
    break;
  }
}
