import type { Message } from '../protocol/messages.ts';
import { readLinkTest, LINK_TEST_FINAL, type LinkTestResult } from '../protocol/link-test.ts';

type Context = { device: string; boot: string; session: number };
type Request = Omit<Extract<Message, { type: 'linkTest' }>, 'link'>;
export type LinkTestEntry = LinkTestResult & Readonly<{ id: string; destination: string }>;

const POLL_MS = 400;
/** The board settles every test well inside this, so silence for longer means the reply was lost. */
const GIVE_UP_MS = 60000;

/**
 * One test at a time against one node. A test is started once and never repeated: a lost status is
 * read again by query, and a lost link ends the test as `unknown`. Nothing here is saved.
 */
export class LinkTests {
  readonly incarnation: string;
  last: LinkTestEntry | undefined;
  #counter: number;
  #context: Context | undefined;
  #pollAt = 0;
  #until = 0;
  /** When the board said it would accept another test. */
  #readyAt = 0;

  /** `seed` keeps IDs from repeating after a reload, when the board still holds the last one. */
  constructor(owner: string, seed = Math.floor(Date.now() / 1000)) {
    this.incarnation = owner;
    this.#counter = seed;
  }
  get active() {
    return !!this.last && !(LINK_TEST_FINAL as readonly string[]).includes(this.last.state);
  }
  /** Milliseconds until `start` may be called again; 0 when it may be called now. */
  waitMs(now: number) {
    return Math.max(0, this.#readyAt - now);
  }
  /** `detail` asks a repeater how it is doing. Only firmware with repeaters answers it (D90). */
  start(context: Context, destination: string, now: number, detail = false): Request {
    if (this.active) throw new Error('A link test is already running');
    if (this.waitMs(now)) throw new Error('The radio needs a pause between link tests');
    if (this.#counter >= 0xffffffff) throw new Error('link test counter exhausted');
    const id = `${this.incarnation}:${++this.#counter}`;
    this.last = Object.freeze({ id, destination, state: 'queued' as const, waitMs: 0 });
    this.#context = context;
    this.#pollAt = now + POLL_MS;
    this.#until = now + GIVE_UP_MS;
    return {
      type: 'linkTest',
      boot: context.boot,
      id,
      action: 1,
      destination,
      ...(detail ? { detail: 1 } : {}),
    };
  }
  tick(now: number, context?: Context): Request | undefined {
    const current = this.#context;
    if (
      !context ||
      !current ||
      context.session !== current.session ||
      context.boot !== current.boot ||
      context.device !== current.device
    ) {
      if (this.active) this.#end('link-lost');
      this.#context = undefined;
      this.#readyAt = 0;
      return;
    }
    if (!this.active) return;
    if (now >= this.#until) {
      this.#end('no-status');
      return;
    }
    if (now < this.#pollAt) return;
    this.#pollAt = now + POLL_MS;
    return { type: 'linkTest', boot: context.boot, id: this.last!.id, action: 0 };
  }
  receive(session: number, message: Extract<Message, { type: 'linkTestStatus' }>, now: number) {
    if (
      !this.active ||
      this.#context?.session !== session ||
      message.boot !== this.#context.boot ||
      message.id !== this.last!.id
    )
      return;
    const result = readLinkTest(message);
    if (!result || (this.last!.state === 'sent' && result.state === 'queued')) return;
    this.last = Object.freeze({
      id: this.last!.id,
      destination: this.last!.destination,
      ...result,
    });
    this.#readyAt = now + result.waitMs;
  }
  #end(reason: string) {
    const { id, destination } = this.last!;
    this.last = Object.freeze({ id, destination, state: 'unknown' as const, reason, waitMs: 0 });
  }
}
