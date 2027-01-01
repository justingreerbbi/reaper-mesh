import { readFirmwareBlock, readFirmwareName } from '../protocol/firmware-update.ts';
import type { Message } from '../protocol/messages.ts';

type Request = Extract<Message, { type: 'updateRequest' }>;
type Reply = Omit<Extract<Message, { type: 'updateStatus' }>, 'link' | 'boot'>;
const BLOCK_BYTES = 1024;

/**
 * A pretend radio's side of a wireless firmware update (D91), with the rules of the firmware's
 * Updater but no flash. It keeps its transfer when the link drops, as a board does.
 */
export class SimulatedUpdater {
  board: string;
  /** Someone holds the pretend button this long after an update asks for it. */
  buttonAfterMs = 3000;
  allowed = false;
  /** Fails its first start, so the board goes back to what it had. */
  broken = false;
  state: Reply['state'] = 'idle';
  received = 0;
  size = 0;
  sha256: string | undefined;
  #image = new Uint8Array();
  #approvedUntil = 0;
  #askedAt = 0;
  /** What the board runs after its restart. */
  onInstalled: (firmware: string) => void;

  constructor(board: string, onInstalled: (firmware: string) => void) {
    this.board = board;
    this.onInstalled = onInstalled;
  }
  approve() {
    this.#approvedUntil = Date.now() + 120_000;
  }
  get approved() {
    if (this.#askedAt && Date.now() - this.#askedAt >= this.buttonAfterMs) {
      this.#askedAt = 0;
      this.approve();
    }
    return Math.max(0, Math.ceil((this.#approvedUntil - Date.now()) / 1000));
  }
  handle(request: Request): Reply {
    let reason: string | undefined;
    const may = () => this.allowed || this.approved > 0;
    if (request.action === 1) {
      const same = this.sha256 === request.sha256 && this.size === request.size;
      if (this.state !== 'receiving' || !same) {
        if (!may()) {
          reason = 'needs-button';
          this.#askedAt ||= Date.now();
        } else {
          this.state = 'receiving';
          this.size = request.size ?? 0;
          this.sha256 = request.sha256;
          this.#image = new Uint8Array(this.size);
          this.received = 0;
        }
      }
    } else if (request.action === 2) {
      const name = readFirmwareName(this.#image);
      if (this.state !== 'receiving') reason = 'not-started';
      else if (this.received !== this.size) reason = 'incomplete';
      else if (!name) reason = 'not-firmware';
      else if (name.board !== this.board) reason = 'wrong-board';
      if (reason && reason !== 'incomplete') this.#clear('failed');
      if (!reason) {
        this.state = 'restarting';
        const firmware = name!.firmware;
        setTimeout(() => {
          this.#clear('idle');
          if (!this.broken) this.onInstalled(firmware);
          else this.onInstalled('');
        }, 50);
      }
    } else if (request.action === 3) this.#clear('idle');
    else if (request.action === 4) {
      if (may()) this.allowed = true;
      else reason = 'needs-button';
    } else if (request.action === 5) this.allowed = false;
    return this.#reply(request.request, reason);
  }
  /** A payload that is a firmware block gets an answer. Anything else is a message. */
  block(payload: Uint8Array): Reply | undefined {
    const block = readFirmwareBlock(payload);
    if (!block) return undefined;
    if (this.state !== 'receiving') return this.#reply(0, 'not-started');
    if (!this.sha256?.startsWith(block.hash)) return this.#reply(0, 'damaged');
    if (block.offset === this.received) {
      this.#image.set(block.data, block.offset);
      this.received += block.data.length;
    }
    return this.#reply(0);
  }
  #clear(state: string) {
    this.state = state;
    this.received = this.size = 0;
    this.sha256 = undefined;
  }
  #reply(request: number, reason?: string): Reply {
    return {
      type: 'updateStatus',
      request,
      state: this.state === 'failed' ? 'failed' : reason ? 'refused' : this.state,
      received: this.received,
      size: this.size,
      blockBytes: BLOCK_BYTES,
      board: this.board,
      allowed: this.allowed ? 1 : 0,
      approved: this.approved,
      ...(this.sha256 ? { sha256: this.sha256 } : {}),
      ...(reason ? { reason } : {}),
    };
  }
}
