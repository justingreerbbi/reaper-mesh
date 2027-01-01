// Repeater mode (D90): the choices to make, how a repeater says it is doing, and the ones this app
// has met. No DOM. The mobile app has a port of this file.
import type { RepeaterAnswer } from '../../packages/agent-core/repeater.ts';
import type { RepeaterHealth, Signal } from '../../packages/protocol/link-test.ts';

export const REPEATER_INTRO =
  'A repeater passes messages on, so people farther apart can reach each other. Put it somewhere high, give it power, and leave it. It looks after its own radio settings.';
export const REPEATER_GIVES_UP =
  "While this is on, the radio doesn't take in messages, send its own, or announce itself or its position. It does answer with its name when someone nearby searches. Your other settings come back when you turn it off.";
export const REPEATER_WORKING =
  'You can disconnect and leave it. It starts again by itself after a power cut.';
export const REPEATER_BLOCK =
  "This radio is a repeater. It passes messages on, and doesn't send or receive its own.";
export const REPEATER_FIRMWARE = "Update this radio's firmware to use it as a repeater.";
export const REPEATER_RECIPIENT =
  'This is a repeater. It passes messages on, and nobody reads the ones sent to it.';
export const TEST_HELP =
  'Sends one short test, and shows how well the two radios hear each other. A repeater also says how it is doing. Your radio has to reach it directly, not through another radio.';
export const TEST_FIRMWARE = "Update this radio's firmware to test a connection.";
export const TEAM_REPEATER =
  "This one works for a team. It holds no key to answer with, so its screen is the place to see how it's doing.";
export const REPEATER_REGION = {
  unset: 'This sets the radio to the US region. Only use it in the US.',
  other: 'Reaper Mesh can only send in the US region for now, so this radio can’t be a repeater.',
};
/** What General says while the stored settings wait. */
export const REPEATER_GENERAL =
  'This radio is a repeater, so it sets its own power, relaying, announcing and position. Only its name, region, range and screen can be changed here. Turn the repeater off in Device to use the rest.';

export type RepeaterNetwork = 'everyone' | 'team' | 'keep';
/** Who a repeater can work for, with the likeliest first. `keep` is a team this app doesn't have. */
export function repeaterNetworks(
  networkMode: number | undefined,
  teamName: string | undefined,
  onTeam: boolean,
): { value: RepeaterNetwork; label: string }[] {
  const everyone = { value: 'everyone', label: 'Everyone nearby' } as const;
  const team = teamName ? ({ value: 'team', label: teamName } as const) : undefined;
  if (networkMode === undefined) return [];
  if (networkMode === 2 && !onTeam)
    return [{ value: 'keep', label: "The team it's on" }, ...(team ? [team] : []), everyone];
  if (!team) return [everyone];
  return networkMode === 1 ? [everyone, team] : [team, everyone];
}
export const NETWORK_NOTES: Readonly<Record<RepeaterNetwork, string>> = {
  everyone: 'It passes on messages for everyone in Open mode. Private ones stay private.',
  team: "It passes on your team's messages and can't read them, so losing it gives nothing away.",
  keep: 'It keeps passing on messages for the team it was added to.',
};

/** "5 days", "3 h 20 min". Long times are rounded, since only a recent restart matters. */
export function runningFor(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return 'Under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}
export function batteryText(health: RepeaterHealth) {
  const volts = health.batteryMv ? `${(health.batteryMv / 1000).toFixed(2)} V` : '';
  if (health.batteryPercent === undefined) return volts || 'Not reported';
  return `${health.batteryPercent}%${volts ? ` (${volts})` : ''}`;
}
export function healthFacts(health: RepeaterHealth): [string, string][] {
  return [
    ['Battery', batteryText(health)],
    ['Running for', runningFor(health.uptime)],
    ['Passed on', `${health.forwarded} ${health.forwarded === 1 ? 'packet' : 'packets'}`],
  ];
}
/**
 * Under about a sixth full by the curve in RAKwireless's battery example. Only a guess for other cells,
 * and it says nothing when something regulates the voltage.
 */
const LOW_BATTERY_MV = 3650;
/** Low enough that somebody should go there. */
export const batteryLow = (health: RepeaterHealth) =>
  health.batteryPercent === undefined
    ? !!health.batteryMv && health.batteryMv < LOW_BATTERY_MV
    : health.batteryPercent < 20;
/** What a voltage can and can't say, for a radio that has no fuel gauge. */
export const batteryNote = (health: RepeaterHealth) =>
  health.batteryPercent === undefined && health.batteryMv
    ? "This radio measures only the voltage at its battery connector. A full lithium cell is about 4.2 V. It can't tell whether it is charging, but the voltage rises while it is."
    : '';

const signal = (value: Signal) => `${value.rssi} dBm, ${value.snr.toFixed(1)} dB`;
/** What a check found, and what to do about it. */
export function checkResult(
  answer: RepeaterAnswer,
  repeater = true,
): {
  tone: 'good' | 'warn' | 'bad' | 'muted';
  text: string;
  facts: [string, string][];
} {
  const heard: [string, string][] = [
    ...(answer.heard ? [['It heard you', signal(answer.heard)] as [string, string]] : []),
    ...(answer.reply ? [['You heard it', signal(answer.reply)] as [string, string]] : []),
  ];
  switch (answer.state) {
    case 'asking':
      return { tone: 'muted', text: 'Asking…', facts: [] };
    case 'answered': {
      const low = batteryLow(answer.health!);
      return {
        tone: low ? 'warn' : 'good',
        text: low ? 'Working, but its battery is low.' : 'Working.',
        facts: [...healthFacts(answer.health!), ...heard],
      };
    }
    case 'plain':
      return {
        tone: repeater ? 'warn' : 'good',
        text: repeater ? "It answered, but it isn't set as a repeater." : 'It answered.',
        facts: heard,
      };
    case 'silent':
      return {
        tone: 'bad',
        text: "No answer after three tries. Move closer and try again, since a test can't go through another radio. If it stays quiet nearby, check its power and antenna. A radio that doesn't know you answers only while Reply to discovery is on.",
        facts: [],
      };
    case 'failed':
      return {
        tone: 'warn',
        text:
          answer.reason === 'busy'
            ? 'Your radio has reached its sending limit. Try again in a minute.'
            : "The test wasn't sent. Make sure your radio is connected and turned on, then try again.",
        facts: [],
      };
  }
}

/** A repeater this app set up, or that answered as one. */
export type KnownRepeater = Readonly<{
  node: string;
  name: string;
  /** Works for a team. It holds no key to answer a check with. */
  team?: boolean;
  /** When it last said how it is, and what it said. */
  at?: number;
  health?: RepeaterHealth;
}>;
export const REPEATERS_KEY = 'reaper-mesh.repeaters.v1';
const MAX_REPEATERS = 32;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
function readRow(value: unknown): KnownRepeater | undefined {
  const row = value as KnownRepeater | null;
  if (typeof row?.node !== 'string' || typeof row.name !== 'string') return undefined;
  const { health } = row;
  const usable = count(row.at) && !!health && count(health.uptime) && count(health.forwarded);
  return {
    node: row.node,
    name: row.name,
    ...(row.team === true ? { team: true } : {}),
    ...(usable
      ? {
          at: row.at,
          health: {
            uptime: health.uptime,
            forwarded: health.forwarded,
            ...(count(health.batteryPercent) ? { batteryPercent: health.batteryPercent } : {}),
            ...(count(health.batteryMv) ? { batteryMv: health.batteryMv } : {}),
          },
        }
      : {}),
  };
}
export function readRepeaters(store: Pick<Storage, 'getItem'>): KnownRepeater[] {
  try {
    const saved: unknown = JSON.parse(store.getItem(REPEATERS_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.flatMap(row => readRow(row) ?? []) : [];
  } catch {
    return [];
  }
}
/** The newest first. What isn't given stays as it was. */
export function rememberRepeater(store: Store, repeater: KnownRepeater) {
  const rows = readRepeaters(store);
  const before = rows.find(row => row.node === repeater.node);
  const next = readRow({ ...before, ...repeater, name: repeater.name || before?.name || '' })!;
  if (before && JSON.stringify(before) === JSON.stringify(next)) return;
  store.setItem(
    REPEATERS_KEY,
    JSON.stringify([next, ...rows.filter(row => row !== before)].slice(0, MAX_REPEATERS)),
  );
}
export function forgetRepeater(store: Store, node: string) {
  const rows = readRepeaters(store);
  if (rows.some(row => row.node === node))
    store.setItem(REPEATERS_KEY, JSON.stringify(rows.filter(row => row.node !== node)));
}
