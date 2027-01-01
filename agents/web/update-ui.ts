// The update page: new firmware for the connected radio over the link it already has (D91).
import { imageProblem, type FirmwareImage } from '../../packages/agent-core/firmware-update.ts';
import { firmwareVersion, readFirmwareName } from '../../packages/protocol/firmware-update.ts';
import { current, desktopApp, mode, openLink, render } from './app-state.ts';
import { element, text } from './dom.ts';
import { keepAwake } from './keep-awake.ts';
import { isShowing, onPageChange } from './nav.ts';
import { confirmSheet, setNotice } from './ui.ts';
import {
  FIRMWARE_URL,
  UPDATE_ALLOW,
  UPDATE_ALLOW_NOTE,
  UPDATE_BUTTON,
  UPDATE_BUTTON_FIRST,
  UPDATE_COPY_WARNING,
  UPDATE_INTRO,
  UPDATE_OFFLINE,
  UPDATE_OLD_FIRMWARE,
  canInstall,
  copiesAtEnd,
  offerText,
  publishedFirmware,
  updateProblem,
  updateView,
  type PublishedFirmware,
} from './update-words.ts';

let working = false;
/** What the website had at the last check, and for which board. Undefined firmware is none. */
let checked: { board: string; found?: PublishedFirmware } | undefined;
/** The radio was asked to change the switch, and this is what it should become. */
let allowing: boolean | undefined;

/** The firmware next to this page on the website; a local copy of the portal asks the website. */
const source = () =>
  location.pathname.startsWith('/web/') && !desktopApp
    ? new URL('../flash/firmware/', location.href).href
    : FIRMWARE_URL;

async function fetchPart(url: string, limit: number) {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new Error(UPDATE_OFFLINE);
  }
  if (!response.ok) throw new Error(UPDATE_OFFLINE);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length > limit) throw new Error("The website's firmware is damaged.");
  return data;
}
async function image(data: Uint8Array<ArrayBuffer>): Promise<FirmwareImage> {
  const name = readFirmwareName(data);
  if (!name) throw new Error(updateProblem('not-firmware'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return { ...name, data, sha256 };
}

const link = () => {
  const { connection } = current().adapter;
  const { status } = connection.firmwareUpdate;
  return connection.sync.state === 'ready' && connection.supportsUpdates && status
    ? { board: status.board, running: connection.capabilities!.firmware, status }
    : undefined;
};

export function renderUpdate() {
  const { connection } = current().adapter;
  const { firmwareUpdate } = connection;
  const ready = connection.sync.state === 'ready';
  const running = ready ? connection.capabilities?.firmware : undefined;
  const view = updateView(firmwareUpdate.job);
  const busy = firmwareUpdate.active;
  keepAwake('update', busy);
  text(
    'row-update',
    busy
      ? (view?.text ?? '')
      : running
        ? `This radio runs ${firmwareVersion(running) ?? running}`
        : 'Over Bluetooth or USB',
  );
  const showing = isShowing('update');
  connection.firmwareUpdate.watch(showing);
  if (!showing) return;
  setNotice(
    'update-support',
    busy
      ? undefined
      : !ready
        ? 'Connect a radio to update it.'
        : connection.supportsUpdates
          ? (connection.writeBlockReason ?? undefined)
          : UPDATE_OLD_FIRMWARE,
    'warn',
  );
  setNotice('update-result', view?.text, view?.tone ?? 'warn');
  const progress = element<HTMLProgressElement>('update-progress');
  progress.hidden = view?.percent === undefined;
  progress.value = view?.percent ?? 0;
  text(
    'update-running',
    running ? `Version ${firmwareVersion(running) ?? running}` : 'No radio connected',
  );
  const radio = link();
  const usable = !!radio && !connection.writeBlockReason;
  const offer = checked && radio?.board === checked.board ? checked : undefined;
  text(
    'update-offer',
    !busy && offer && radio ? offerText(offer.found?.firmware, radio.running) : '',
  );
  const installable =
    !busy && !!offer?.found && !!radio && canInstall(offer.found.firmware, radio.running);
  const start = element<HTMLButtonElement>('update-start');
  start.hidden = !installable;
  start.disabled = !usable || working;
  text(
    'update-start',
    offer?.found?.firmware === radio?.running
      ? 'Install it again'
      : `Install ${firmwareVersion(offer?.found?.firmware ?? '') ?? ''}`,
  );
  const check = element<HTMLButtonElement>('update-check');
  check.hidden = busy;
  check.disabled = !usable || working;
  text('update-check', working ? 'Working…' : 'Check for new firmware');
  element('update-cancel').hidden = !view?.cancel;
  element('update-copy').hidden = !copiesAtEnd(radio?.board);
  const free = openLink.transport !== 'ble' || mode.value === 'demo';
  element('update-button').hidden =
    busy || !usable || free || radio.status.allowed === 1 || radio.status.approved > 0;
  element('update-allow-card').hidden = !radio;
  const allow = element<HTMLInputElement>('update-allow');
  if (radio && allowing !== undefined) {
    if (radio.status.allowed === (allowing ? 1 : 0)) {
      allowing = undefined;
      setNotice('update-allow-error', undefined);
    } else if (radio.status.reason) {
      allowing = undefined;
      setNotice(
        'update-allow-error',
        radio.status.reason === 'needs-button' ? UPDATE_BUTTON : updateProblem(radio.status.reason),
        'warn',
      );
    }
  }
  allow.checked = allowing ?? radio?.status.allowed === 1;
  allow.disabled = !usable || busy || allowing !== undefined;
  element<HTMLButtonElement>('update-file-choose').disabled = !usable || busy || working;
}

async function act(action: () => Promise<void>) {
  if (working) return;
  working = true;
  setNotice('update-error', undefined);
  render();
  try {
    await action();
  } catch (error) {
    setNotice('update-error', error instanceof Error ? error.message : String(error), 'bad');
  } finally {
    working = false;
    render();
  }
}

const check = () =>
  act(async () => {
    const board = link()?.board;
    if (!board) return;
    checked = undefined;
    const list = JSON.parse(
      new TextDecoder().decode(await fetchPart(`${source()}index.json`, 1_000_000)),
    );
    checked = { board, found: publishedFirmware(list, board, source()) };
  });

async function install(firmware: FirmwareImage) {
  const radio = link();
  if (!radio) throw new Error('The radio is not connected.');
  const problem = imageProblem(firmware, radio.board, radio.running);
  if (problem) throw new Error(updateProblem(problem));
  const yes = await confirmSheet({
    title: `Install version ${firmwareVersion(firmware.firmware)}?`,
    body: copiesAtEnd(radio.board)
      ? UPDATE_COPY_WARNING
      : 'It takes a few minutes over Bluetooth. The radio restarts once at the end. If the new firmware does not start, the radio goes back to what it has now.',
    confirm: 'Install',
  });
  if (yes) current().adapter.startUpdate(firmware);
}

const start = () =>
  act(async () => {
    const found = checked?.found;
    if (!found) return;
    const data = await fetchPart(found.url, found.size);
    const ready = await image(data);
    if (data.length !== found.size || ready.sha256 !== found.sha256)
      throw new Error('The firmware did not download correctly. Try again.');
    await install(ready);
  });

export function initUpdate() {
  text('update-intro', UPDATE_INTRO);
  text('update-copy', UPDATE_COPY_WARNING);
  text('update-button', UPDATE_BUTTON_FIRST);
  text('update-allow-label', UPDATE_ALLOW);
  text('update-allow-note', UPDATE_ALLOW_NOTE);
  onPageChange(left => {
    if (left !== 'update') return;
    allowing = undefined;
    setNotice('update-error', undefined);
    setNotice('update-allow-error', undefined);
  });
  element('update-check').addEventListener('click', () => void check());
  element('update-start').addEventListener('click', () => void start());
  element('update-cancel').addEventListener('click', () => {
    current().adapter.cancelUpdate();
    render();
  });
  element('update-allow').addEventListener('change', () => {
    allowing = element<HTMLInputElement>('update-allow').checked;
    setNotice('update-allow-error', undefined);
    try {
      current().adapter.allowUpdates(allowing);
    } catch {
      allowing = undefined;
    }
    render();
  });
  const file = element<HTMLInputElement>('update-file');
  element('update-file-choose').addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (chosen)
      void act(async () => {
        if (chosen.size > 0x200000) throw new Error(updateProblem('too-large'));
        await install(await image(new Uint8Array(await chosen.arrayBuffer())));
      });
  });
}
