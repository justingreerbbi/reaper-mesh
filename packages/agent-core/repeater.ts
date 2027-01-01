import type { RepeaterHealth, Signal } from '../protocol/link-test.ts';
import type { RadioConfig } from '../protocol/radio-config.ts';
import type { Connection } from './connection.ts';
import type { Config } from './sync.ts';

/**
 * The radio settings a board works with. A repeater ignores most of its stored ones (D90), and the
 * firmware's `effective` decides the same.
 */
export function workingRadio(config: Config | undefined): RadioConfig | undefined {
  const radio = config?.radio;
  return radio && config.repeater
    ? { ...radio, mode: 'mesh', level: 'high', boost: false, relay: true }
    : radio;
}

export type RepeaterAnswer = Readonly<{
  node: string;
  /** `plain` answered, but isn't set as a repeater. `silent` never answered. */
  state: 'asking' | 'answered' | 'plain' | 'silent' | 'failed';
  reason?: string;
  health?: RepeaterHealth;
  heard?: Signal;
  reply?: Signal;
}>;

const TRIES = 3;
/** Past this the board is waiting on an airtime limit, and the person is told instead. */
const GIVE_UP_MS = 90000;

/**
 * Asks one repeater how it is doing, up to three times, since one lost packet says little. The board
 * decides how soon each try may go.
 */
export class RepeaterCheck {
  last: RepeaterAnswer | undefined;
  /** Whether the test asks the radio what it is, which has to go unhidden. */
  detail = true;
  #sent: string | undefined;
  #tries = 0;
  #until = 0;
  #retryAt = 0;

  get asking() {
    return this.last?.state === 'asking';
  }
  /** Without `detail` it is an ordinary link test, which is hidden when the two know each other. */
  start(node: string, now: number, detail = true) {
    if (this.asking) throw new Error('A check is already running');
    this.detail = detail;
    this.last = Object.freeze({ node, state: 'asking' as const });
    this.#sent = undefined;
    this.#tries = 0;
    this.#retryAt = 0;
    this.#until = now + GIVE_UP_MS;
  }
  stop() {
    if (this.asking) this.last = undefined;
  }
  /** Call often, after `connection.tick`. Returns true when the answer is in. */
  tick(
    connection: Pick<
      Connection,
      | 'linkTests'
      | 'startLinkTest'
      | 'supportsLinkTests'
      | 'supportsRepeater'
      | 'writeBlockReason'
      | 'sync'
    >,
    now: number,
  ) {
    if (!this.asking) return false;
    const { node } = this.last!,
      tests = connection.linkTests;
    const end = (answer: Omit<RepeaterAnswer, 'node'>) => {
      this.last = Object.freeze({ node, ...answer });
      return true;
    };
    if (
      connection.sync.state !== 'ready' ||
      !(this.detail ? connection.supportsRepeater : connection.supportsLinkTests) ||
      connection.writeBlockReason
    )
      return end({ state: 'failed', reason: 'link' });
    if (this.#sent) {
      if (tests.last?.id !== this.#sent) return end({ state: 'failed', reason: 'link' });
      if (tests.active) return false;
      this.#sent = undefined;
      const { state, reason, health, heard, reply } = tests.last;
      if (state === 'answered')
        return end({
          state: health ? 'answered' : 'plain',
          ...(health ? { health } : {}),
          ...(heard ? { heard } : {}),
          ...(reply ? { reply } : {}),
        });
      // Refused before sending: only a pause passes by itself.
      if (state === 'rejected' && reason !== 'too-soon' && reason !== 'busy')
        return end({ state: 'failed', ...(reason ? { reason } : {}) });
      if (state === 'rejected') {
        this.#tries--;
        this.#retryAt = now + 1000;
      }
      if (this.#tries >= TRIES)
        return end(
          state === 'lost' ? { state: 'silent' } : { state: 'failed', reason: reason ?? 'link' },
        );
    }
    if (now >= this.#until) return end({ state: 'failed', reason: 'busy' });
    if (now < this.#retryAt || tests.active || tests.waitMs(now)) return false;
    this.#sent = connection.startLinkTest(node, now, this.detail);
    this.#tries++;
    return false;
  }
}
