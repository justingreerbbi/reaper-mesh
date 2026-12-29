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
  return Object.freeze({
    state: message.state as LinkTestState,
    waitMs: message.waitMs,
    ...(message.reason !== undefined ? { reason: message.reason } : {}),
    ...(message.roundTripMs !== undefined ? { roundTripMs: message.roundTripMs } : {}),
    ...(heard ? { heard } : {}),
    ...(reply ? { reply } : {}),
  });
}
