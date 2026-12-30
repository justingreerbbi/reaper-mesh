// Giving a radio a new random ID, and erasing one (D78). Both restart it.
import { current, encryption, recovery, render } from './app-state.ts';
import { element, text } from './dom.ts';
import { lastDeviceId } from './messages-ui.ts';
import { ERASE_BODY, NEW_ID_BODY } from './reset-words.ts';
import { confirmSheet, setNotice } from './ui.ts';

const CONFIRM_MS = 5000;
/** What was asked of which radio, until its answer or its restart. */
let asked: { device: string; action: 'new-id' | 'erase'; until: number } | undefined;
/** A relay with a new ID is still a relay, and must not be given the team's own key. */
let relayUntil = 0;
let lastReset: string | undefined;
let result: { tone: 'good' | 'bad' | 'warn'; text: string } | undefined;

export function renderReset() {
  const { connection } = current().adapter;
  const { device, sync } = connection;
  const now = Date.now();
  const ready = sync.state === 'ready';
  if (ready && device && relayUntil && lastReset && device !== lastReset) {
    if (now < relayUntil && encryption?.unlocked && encryption.team && recovery.writable)
      encryption.enrollTeamRadio(device, 'relay');
    relayUntil = 0;
  }
  if (asked) {
    const { action } = asked;
    if (connection.resetState === 'refused') {
      result = {
        tone: 'bad',
        text: 'The radio refused. Connect it over USB, or hold its button to open pairing, then try again.',
      };
      asked = undefined;
    } else if (connection.resetState === 'ok' || !ready || device !== asked.device) {
      result = {
        tone: 'good',
        text:
          action === 'new-id'
            ? 'Done. The radio is restarting with a new ID.'
            : 'Done. The radio is restarting empty. Set it up again from Device.',
      };
      asked = undefined;
    } else if (now > asked.until || connection.resetState) {
      result = { tone: 'bad', text: "The radio didn't do it. Try again." };
      asked = undefined;
    }
  }
  text('radio-id', lastDeviceId() ?? 'No radio connected');
  const can = ready && connection.supportsReset && !asked;
  element<HTMLButtonElement>('radio-new-id').disabled = !can;
  element<HTMLButtonElement>('radio-erase').disabled = !can;
  const problem =
    ready && !connection.supportsReset ? "Update this radio's firmware to do this." : undefined;
  setNotice('radio-reset-result', result?.text ?? problem, result?.tone ?? 'warn');
}

async function ask(action: 'new-id' | 'erase') {
  const { adapter } = current();
  const { device } = adapter.connection;
  if (!device) return;
  const newId = action === 'new-id';
  const yes = await confirmSheet({
    title: newId ? 'Give this radio a new ID?' : 'Erase this radio?',
    body: newId ? NEW_ID_BODY : ERASE_BODY,
    confirm: newId ? 'New ID' : 'Erase',
    danger: true,
  });
  if (!yes) return;
  result = undefined;
  try {
    if (adapter.connection.device !== device) throw new Error('The radio changed. Try again.');
    lastReset = device;
    if (newId && encryption?.teamRadioRole(device) === 'relay') relayUntil = Date.now() + 120_000;
    adapter.resetDevice(action);
    asked = { device, action, until: Date.now() + CONFIRM_MS };
  } catch (error) {
    result = { tone: 'bad', text: error instanceof Error ? error.message : String(error) };
  }
  render();
}

export function initReset() {
  element('radio-new-id').addEventListener('click', () => void ask('new-id'));
  element('radio-erase').addEventListener('click', () => void ask('erase'));
}
