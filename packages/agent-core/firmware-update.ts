/**
 * Sends a firmware image to the connected radio over whatever link the app has (D91). It carries on
 * by itself after the link drops, and after the restart it checks what the radio really runs.
 */
import { compareFirmware, firmwareBlock, type FirmwareName } from '../protocol/firmware-update.ts';
import type { Message } from '../protocol/messages.ts';

export type UpdateStatus = Extract<Message, { type: 'updateStatus' }>;
type UpdateRequest = Extract<Message, { type: 'updateRequest' }>;
type WithoutLink<T> = T extends unknown ? Omit<T, 'link' | 'boot'> : never;
/** What to send next: a request without its link, or a framed block. */
export type UpdateOutput = WithoutLink<UpdateRequest> | Uint8Array;

export interface FirmwareImage extends FirmwareName {
  data: Uint8Array;
  /** Lowercase hex. */
  sha256: string;
}
/**
 * `button` waits for someone to hold the radio's button. `waiting` is a dropped link: the transfer
 * goes on when the radio is back. `restarting` ends when the radio is back and says what it runs.
 */
export type UpdatePhase =
  'starting' | 'button' | 'sending' | 'waiting' | 'checking' | 'restarting' | 'done' | 'failed';
export interface UpdateJob {
  readonly image: FirmwareImage;
  readonly device: string;
  /** What the radio ran before. */
  readonly before: string;
  phase: UpdatePhase;
  received: number;
  /** The radio's word for what went wrong, or this app's. */
  reason?: string;
}
export interface UpdateLink {
  device: string;
  firmware: string;
}

/** Blocks on their way at once. The radio's Bluetooth buffer holds three. */
const WINDOW = 3;
const STALL_MS = 4000;
const ANSWER_MS = 5000;
/** The radio reads the whole image back before it answers. */
const CHECK_MS = 20000;
const WATCH_MS = 1000;
const ATTEMPTS = 5;
/** Longer than a radio takes to try new firmware and go back to the old one. */
export const RESTART_MS = 180000;

export class FirmwareUpdate {
  job: UpdateJob | undefined;
  /** The radio's last answer: whether it may be updated now, and by what right. */
  status: UpdateStatus | undefined;
  #watched = false;
  #request = 0;
  #pending = 0;
  #action = 0;
  #deadline = 0;
  #nextAsk = 0;
  #sent = 0;
  #progressAt = 0;
  #attempts = 0;
  #restartedAt = 0;

  /** Whether a transfer is under way, so the app should stay awake and connected. */
  get active() {
    return !!this.job && !['done', 'failed'].includes(this.job.phase);
  }
  /** Asks the radio about once a second while something is showing the answer. */
  watch(active: boolean) {
    this.#watched = active;
  }
  start(image: FirmwareImage, link: UpdateLink, now: number) {
    if (this.active) throw new Error('An update is already running.');
    this.job = {
      image,
      device: link.device,
      before: link.firmware,
      phase: 'starting',
      received: 0,
    };
    this.#attempts = 0;
    this.#pending = 0;
    this.#nextAsk = now;
  }
  /** Stops before the radio has changed anything. Returns what tells the radio, if it is there. */
  cancel(now: number): UpdateOutput | undefined {
    if (!this.job || ['checking', 'restarting'].includes(this.job.phase)) return undefined;
    const told = this.active && this.job.phase !== 'waiting';
    this.job = undefined;
    return told ? this.#ask(3, now) : undefined;
  }
  /** Lets paired phones update this radio without its button, or not. */
  allow(on: boolean, now: number) {
    return this.#ask(on ? 4 : 5, now);
  }
  /** The link went away. */
  lost() {
    this.status = undefined;
    this.#pending = 0;
    this.#nextAsk = 0;
    const { job } = this;
    if (!job) return;
    // A restart that came before its answer looks the same. The version settles it.
    if (['starting', 'button', 'sending', 'checking'].includes(job.phase)) job.phase = 'waiting';
  }
  /** What is due now. Call often: after every answer and on a timer. */
  tick(now: number, link: UpdateLink | undefined): UpdateOutput[] {
    const { job } = this;
    if (job?.phase === 'restarting') {
      if (!this.#restartedAt) this.#restartedAt = now;
      if (now - this.#restartedAt >= RESTART_MS) this.#fail('no-return');
    }
    if (!link) return [];
    if (job && this.active && link.device !== job.device) return [];
    if (job && (job.phase === 'waiting' || job.phase === 'restarting')) this.#returned(job, link);
    if (this.#pending && now >= this.#deadline) {
      this.#pending = 0;
      if (this.#action) this.#attempts++;
      if (this.active && this.#attempts >= ATTEMPTS) this.#fail('no-answer');
    }
    if (this.#pending) return [];
    if (job?.phase === 'starting')
      return [
        {
          ...this.#ask(1, now),
          size: job.image.data.length,
          sha256: job.image.sha256,
        } as UpdateOutput,
      ];
    if (job?.phase === 'checking') return [this.#ask(2, now)];
    if (job?.phase === 'sending') return this.#blocks(job, now);
    if ((this.#watched || job?.phase === 'button') && now >= this.#nextAsk)
      return [this.#ask(0, now)];
    return [];
  }
  receive(status: UpdateStatus, now: number) {
    const block = status.request === 0;
    if (!block && status.request !== this.#pending) return;
    this.status = status;
    const action = this.#action;
    if (!block) {
      this.#pending = 0;
      this.#nextAsk = now + WATCH_MS;
    }
    const { job } = this;
    if (!job || !this.active) return;
    const reason = status.reason;
    if (block) {
      if (job.phase !== 'sending') return;
      // The radio restarted or gave up, and no longer knows this image: begin again.
      if (reason === 'not-started') this.#restart(job);
      else if (status.state === 'failed') this.#fail(reason ?? 'damaged');
      else this.#accept(job, status, now);
      return;
    }
    if (action === 0 && job.phase === 'button' && (status.approved || status.allowed)) {
      job.phase = 'starting';
      this.#attempts = 0;
    } else if (action === 1) {
      if (reason === 'needs-button') job.phase = 'button';
      else if (reason) this.#fail(reason);
      else {
        job.phase = 'sending';
        job.received = this.#sent = status.received;
        this.#progressAt = now;
        this.#attempts = 0;
        if (job.received >= job.image.data.length) job.phase = 'checking';
      }
    } else if (action === 2) {
      if (status.state === 'restarting') {
        job.phase = 'restarting';
        this.#restartedAt = now;
      } else if (reason === 'not-started' || reason === 'incomplete') this.#restart(job);
      else this.#fail(reason ?? 'damaged');
    }
  }

  #restart(job: UpdateJob) {
    if (++this.#attempts >= ATTEMPTS) this.#fail('no-answer');
    else job.phase = 'starting';
  }
  #accept(job: UpdateJob, status: UpdateStatus, now: number) {
    if (status.received > job.received) {
      job.received = status.received;
      this.#progressAt = now;
      this.#attempts = 0;
    }
    if (job.received >= job.image.data.length) job.phase = 'checking';
  }
  /** The radio is back after the link dropped or after its restart. */
  #returned(job: UpdateJob, link: UpdateLink) {
    if (link.firmware === job.image.firmware && job.before !== job.image.firmware)
      job.phase = 'done';
    else if (job.phase === 'waiting') {
      job.phase = 'starting';
      this.#attempts = 0;
    } else if (this.status)
      return; // Still the link from before the restart.
    else if (link.firmware === job.image.firmware) job.phase = 'done';
    else this.#fail('went-back');
  }
  #blocks(job: UpdateJob, now: number): UpdateOutput[] {
    const { data, sha256 } = job.image;
    const size = this.status?.blockBytes || 1024;
    if (now - this.#progressAt >= STALL_MS) {
      // Something was lost on the way. Go back to what the radio has.
      this.#sent = job.received;
      this.#progressAt = now;
      if (++this.#attempts >= ATTEMPTS) {
        this.#fail('no-answer');
        return [];
      }
    }
    if (this.#sent < job.received) this.#sent = job.received;
    const out: UpdateOutput[] = [];
    while (this.#sent < data.length && this.#sent < job.received + WINDOW * size) {
      out.push(firmwareBlock(data, sha256, this.#sent, size));
      this.#sent = Math.min(data.length, this.#sent + size);
    }
    return out;
  }
  #ask(action: number, now: number) {
    this.#action = action;
    this.#pending = ++this.#request;
    this.#deadline = now + (action === 2 ? CHECK_MS : ANSWER_MS);
    return { type: 'updateRequest' as const, request: this.#pending, action };
  }
  #fail(reason: string) {
    if (!this.job) return;
    this.job.phase = 'failed';
    this.job.reason = reason;
  }
}

/** Why an image cannot go on this radio, before anything is sent. */
export function imageProblem(
  image: FirmwareName,
  board: string | undefined,
  firmware: string | undefined,
): 'wrong-board' | 'older-firmware' | undefined {
  if (board && image.board !== board) return 'wrong-board';
  if (firmware && (compareFirmware(image.firmware, firmware) ?? 0) < 0) return 'older-firmware';
  return undefined;
}
