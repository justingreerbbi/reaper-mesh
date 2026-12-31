import type { Message } from './messages.generated.ts';

/** Outcomes that will not change. `queued` and `sent` are still in progress. */
export const LINK_TEST_FINAL = ['answered', 'lost', 'failed', 'rejected', 'unknown'] as const;
export const LINK_TEST_STATES = ['queued', 'sent', ...LINK_TEST_FINAL] as const;
export type LinkTestState = (typeof LINK_TEST_STATES)[number];

/** How strongly a frame was heard: dBm, and decibels above the noise. */
export type Signal = Readonly<{ rssi: number; snr: number }>;

/** On the wire, RSSI is dBm + 200 and SNR is quarter-dB + 128, so both are 0 to 255. */
export function readSignal(rssi?: number, snr?: number): Signal | undefined {
  if (rssi === undefined || snr === undefined || rssi > 255 || snr > 255) return;
  return Object.freeze({ rssi: rssi - 200, snr: (snr - 128) / 4 });
}

/** How a repeater is doing, as it says itself (D90). */
export type RepeaterHealth = Readonly<{
  /** Seconds since it last started. */
  uptime: number;
  /** Frames it passed on since then. */
  forwarded: number;
  /** 0 to 100. Absent on a board that can't tell, or that runs without a battery. */
  batteryPercent?: number;
  batteryMv?: number;
}>;
/** Undefined from a board that isn't a repeater. */
export function readHealth(value: {
  uptime?: number;
  forwarded?: number;
  batteryPercent?: number;
  batteryMv?: number;
}): RepeaterHealth | undefined {
  const { uptime, forwarded, batteryPercent, batteryMv } = value;
  if (uptime === undefined || forwarded === undefined) return;
  return Object.freeze({
    uptime,
    forwarded,
    ...(batteryPercent !== undefined && batteryPercent <= 100 ? { batteryPercent } : {}),
    ...(batteryMv ? { batteryMv } : {}),
  });
}

export type LinkTestResult = Readonly<{
  state: LinkTestState;
  reason?: string;
  /** How long until this board accepts another test. */
  waitMs: number;
  roundTripMs?: number;
  /** How the other board heard this one. */
  heard?: Signal;
  /** How this board heard the answer. */
  reply?: Signal;
  /** Set when `detail` was asked for and the other board is a repeater. */
  health?: RepeaterHealth;
}>;
/** Undefined for a status this version does not understand. */
export function readLinkTest(
  message: Extract<Message, { type: 'linkTestStatus' }>,
): LinkTestResult | undefined {
  if (!(LINK_TEST_STATES as readonly string[]).includes(message.state)) return;
  const heard = readSignal(message.heardRssi, message.heardSnr),
    reply = readSignal(message.replyRssi, message.replySnr);
  if (message.state === 'answered' && (!heard || !reply || message.roundTripMs === undefined))
    return;
  const health = message.state === 'answered' ? readHealth(message) : undefined;
  return Object.freeze({
    state: message.state as LinkTestState,
    waitMs: message.waitMs,
    ...(message.reason !== undefined ? { reason: message.reason } : {}),
    ...(message.roundTripMs !== undefined ? { roundTripMs: message.roundTripMs } : {}),
    ...(heard ? { heard } : {}),
    ...(reply ? { reply } : {}),
    ...(health ? { health } : {}),
  });
}
