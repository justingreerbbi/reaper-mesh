// Updating a radio's firmware without a cable (D91): where the firmware comes from and what the
// update page says. The mobile app uses this file too.
import { compareFirmware, firmwareVersion } from '../../packages/protocol/firmware-update.ts';

/** The website's firmware, as tools/build-site.ts publishes it. */
export const FIRMWARE_URL = 'https://reapermesh.com/flash/firmware/';

export interface PublishedFirmware {
  board: string;
  firmware: string;
  url: string;
  size: number;
  sha256: string;
}
/** The one image a running board needs from its build: not the bootloader or partition table. */
const APP_OFFSET: Record<string, number> = {
  ESP32: 0x10000,
  'ESP32-S3': 0x10000,
};

/** What the website has for one board. Undefined if it has none; throws if the list is damaged. */
export function publishedFirmware(
  index: unknown,
  board: string,
  base = FIRMWARE_URL,
): PublishedFirmware | undefined {
  const { format, boards } = (index ?? {}) as { format?: unknown; boards?: unknown };
  if (format !== 1 || !Array.isArray(boards)) throw new Error("The website's list is damaged.");
  const build = boards.find(row => row?.id === board);
  if (!build) return undefined;
  const images = Array.isArray(build.images) ? build.images : [];
  const offset = APP_OFFSET[build.chip];
  const image =
    offset === undefined ? images[0] : images.find((row: any) => row?.offset === offset);
  if (
    typeof build.firmware !== 'string' ||
    !image ||
    !/^[a-z0-9-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.bin$/.test(image.path) ||
    !Number.isInteger(image.size) ||
    image.size <= 0 ||
    image.size > 0x200000 ||
    !/^[0-9a-f]{64}$/.test(image.sha256)
  )
    throw new Error("The website's list is damaged.");
  return {
    board,
    firmware: build.firmware,
    url: base + image.path,
    size: image.size,
    sha256: image.sha256,
  };
}

/** What a check found, for the radio as it is. */
export function offerText(found: string | undefined, running: string) {
  if (!found) return 'The website has no firmware for this kind of radio.';
  const order = compareFirmware(found, running);
  const version = firmwareVersion(found);
  if (order === 0) return `This radio has the newest firmware, ${version}.`;
  if (order !== undefined && order < 0)
    return `This radio has newer firmware than the website, which has ${version}.`;
  return `Version ${version} is ready to install.`;
}
/** Whether the app offers to install what it found: the same version again is fine, older is not. */
export const canInstall = (found: string, running: string) =>
  (compareFirmware(found, running) ?? 1) >= 0;

export const UPDATE_INTRO =
  'New firmware goes to this radio over the connection you have now. Its settings, keys and messages stay. Stay close to the radio until it is done.';
export const UPDATE_BUTTON =
  "Hold the radio's main button for 5 seconds. That shows someone is at the radio, and allows an update for 2 minutes.";
export const UPDATE_BUTTON_FIRST = UPDATE_BUTTON.replace('Hold', 'First, hold');
export const UPDATE_ALLOW = 'Allow without the button';
export const UPDATE_ALLOW_NOTE =
  'For a radio you can’t reach, such as a repeater on a roof, or one without a button. Any phone paired with this radio can then update it. To turn this on, connect over USB or hold the button first.';
export const UPDATE_OLD_FIRMWARE =
  'This radio needs version 0.19.0 or newer before it can be updated without a cable. Install it once over USB with the firmware installer. After that, no cable is needed.';
export const UPDATE_OFFLINE =
  'Could not reach the website. Check the internet connection and try again.';

/** The nRF52840 boards start their firmware from one place, so the last step copies over it. */
export const copiesAtEnd = (board: string | undefined) =>
  board === 't1000-e' || board === 'rak4631';
export const UPDATE_COPY_WARNING =
  'Keep this radio powered. At the end it replaces its firmware, which takes about 10 seconds. If the power goes out during that time, it needs a cable to recover. This has not been tried on a real one of these radios yet, so have a cable at hand.';

const REASONS: Record<string, string> = {
  'wrong-board': 'That firmware is for another kind of radio. Nothing was changed.',
  'older-firmware':
    'That firmware is older than what the radio has, so it might not read its settings. Nothing was changed.',
  'not-firmware': 'That file is not Reaper Mesh firmware for a radio. Nothing was changed.',
  'too-large': 'That file is too large for this radio. Nothing was changed.',
  damaged: 'The firmware arrived damaged, so the radio did not use it. Try again.',
  storage: 'The radio could not store the firmware. It still runs what it had.',
  'low-battery': "The radio's battery is too low. Charge it or plug it in, then try again.",
  busy: 'The radio is still finishing its last update. Try again in a minute.',
  blocked: 'This radio does not accept changes from this app.',
  'no-answer': 'The radio stopped answering. It still runs what it had. Move closer and try again.',
  'no-return':
    'The radio restarted but has not come back yet. Move closer, or connect to it again to see what it runs.',
  'went-back':
    'The new firmware did not start properly, so the radio went back to what it had. Your settings are safe.',
};
export const updateProblem = (reason: string | undefined) =>
  REASONS[reason ?? ''] ?? 'The update did not work. The radio still runs what it had.';

export interface UpdateView {
  text: string;
  tone: 'good' | 'warn' | 'bad';
  /** 0 to 100 while something is being sent. */
  percent?: number;
  /** It can still be stopped. */
  cancel?: boolean;
}
/** What to say about an update that is running or has ended. */
export function updateView(
  job:
    | {
        phase: string;
        received: number;
        reason?: string;
        image: { data: { length: number }; firmware: string };
      }
    | undefined,
): UpdateView | undefined {
  if (!job) return undefined;
  const version = firmwareVersion(job.image.firmware);
  const percent = Math.floor((100 * job.received) / job.image.data.length);
  switch (job.phase) {
    case 'starting':
      return { text: 'Starting…', tone: 'warn', percent, cancel: true };
    case 'button':
      return { text: UPDATE_BUTTON, tone: 'warn', cancel: true };
    case 'sending':
      return {
        text: `Sending version ${version}: ${percent}%. The radio keeps working meanwhile.`,
        tone: 'warn',
        percent,
        cancel: true,
      };
    case 'waiting':
      return {
        text: `The connection dropped at ${percent}%. It carries on from there when the radio is back.`,
        tone: 'warn',
        percent,
        cancel: true,
      };
    case 'checking':
      return { text: 'The radio is checking the firmware…', tone: 'warn', percent: 100 };
    case 'restarting':
      return {
        text: 'The radio is restarting with the new firmware. This takes up to a minute.',
        tone: 'warn',
        percent: 100,
      };
    case 'done':
      return { text: `Done. This radio now runs version ${version}.`, tone: 'good' };
    default:
      return { text: updateProblem(job.reason), tone: 'bad' };
  }
}
