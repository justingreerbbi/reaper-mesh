// The General page: one draft of every setting stored on the device (identity, radio, position,
// discovery, screen), saved together. Also following this browser's position, Bluetooth pairing
// and storage.
import type { FieldDevice } from '../../packages/simulator/field-device.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { chooseBleDevice, pairBleDevice } from '../../packages/agent-core/ble.ts';
import { ConfigModel } from './model.ts';
import {
  bluetooth,
  bluetoothHelp,
  bluetoothProblem,
  clearError,
  current,
  demo,
  mode,
  models,
  openLink,
  preferences,
  recovery,
  render,
  showError,
  writableConfig,
  setError,
} from './app-state.ts';
import { LINK_LOST_MESSAGE, saveDraft, settledMessage, type SaveOutcome } from './config-save.ts';
import { element, text } from './dom.ts';
import { teamOnAir } from './network-ui.ts';
import { invalidateThread } from './messages-ui.ts';
import type { Precision } from '../../packages/protocol/private-location.ts';
import { formatAgo } from './geo.ts';
import { currentFix, wantLocation } from './location.ts';
import { currentPage, isShowing, onPageChange, openPage, openPageOver } from './nav.ts';
import { confirmSheet, downloadBlob, setNotice } from './ui.ts';
import {
  MAX_ACCURACY_METERS,
  MAX_FIX_AGE_MS,
  POSITION_SENT_KEY,
  followUpdate,
  followsBrowser,
  STOPPED_FOLLOWING,
  stoppedElsewhere,
  type Fix,
} from './position-feed.ts';
import { onLocalAppStop } from './access-ui.ts';
import { REPEATER_GENERAL } from './repeater.ts';
import { OTHER_NETWORKS_WARNING, otherNetworksIdle } from './other-networks.ts';
import {
  SECTION_LABELS,
  draftProblem,
  rangeWarnings,
  type PositionChoice,
  type RadioDraft,
  type Section,
  type SettingsDraft,
} from './settings-draft.ts';

const input = (id: string) => element<HTMLInputElement>(id);
const select = (id: string) => element<HTMLSelectElement>(id);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What the last save did, shown in the save bar until the next edit. Good news fades. */
let saveResult: { tone: 'good' | 'bad'; text: string; until: number } | undefined;
const SAVED_NOTE_MS = 8000;

/** Keeps a value the device has that this portal doesn't offer selectable, not silently replaced. */
function keepCustomOption(control: HTMLSelectElement, value: string, label: string) {
  control.querySelector('option[data-custom]')?.remove();
  if (![...control.options].some(option => option.value === value)) {
    const option = new Option(label, value);
    option.dataset.custom = '';
    control.add(option);
  }
  control.value = value;
}
/** A text field follows the draft, except while it is being typed in. */
function showText(id: string, value: string) {
  const control = input(id);
  if (document.activeElement !== control && control.value !== value) control.value = value;
}

/** Opens General at one of its sections. */
export function openSection(section: Section) {
  if (currentPage() === 'channel') openPageOver('general');
  else openPage('general');
  element(`section-${section}`).scrollIntoView({ block: 'start' });
}

// ---- Following this browser's location ----

let lastSentAt = 0;
let lastPosition = '';
try {
  lastSentAt = Number(localStorage.getItem(POSITION_SENT_KEY)) || 0;
} catch {
  // Starts from zero: the worst case is one early update.
}
function recordPositionChange() {
  lastSentAt = Date.now();
  try {
    localStorage.setItem(POSITION_SENT_KEY, String(lastSentAt));
  } catch {
    // Only matters across a reload.
  }
}
/** One position for the fixed-position fields: the USB GPS if that is the source, else the browser. */
function browserFix() {
  if (preferences.locationSource === 'gps') {
    const fix = currentFix(MAX_FIX_AGE_MS);
    return fix
      ? Promise.resolve({ latitude: fix.lngLat[1], longitude: fix.lngLat[0] })
      : Promise.reject(new Error('No position from the USB GPS yet. Check it in This app.'));
  }
  return new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('This browser has no location access.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => resolve(position.coords),
      error => reject(new Error(error.message)),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}

/** Writes the browser's location to the connected device, if that device was chosen to follow it. */
function publishPosition() {
  const model = current();
  const { connection } = model.adapter;
  const { sync } = connection;
  if (stoppedElsewhere(model, localStorage)) {
    model.followsBrowser = false;
    setError(STOPPED_FOLLOWING);
  }
  const following = followsBrowser(localStorage, connection.device);
  const ready = sync.state === 'ready';
  // The location source runs only while something needs it; this is one.
  wantLocation('device', following && ready);
  const latest = currentFix(MAX_FIX_AGE_MS);
  // A fix worse than this could put the device somewhere it isn't.
  const fix: Fix | undefined =
    latest && (latest.accuracy === null || latest.accuracy <= MAX_ACCURACY_METERS)
      ? { lngLat: latest.lngLat, at: latest.at }
      : undefined;

  // Any position change restarts the device's beacon timer, whoever made it.
  const saved = sync.config?.position;
  const signature = saved
    ? `${saved.source}:${saved.share}:${saved.latitude}:${saved.longitude}`
    : '';
  if (ready && signature !== lastPosition) {
    if (lastPosition) recordPositionChange();
    lastPosition = signature;
  }

  const update = followUpdate({ model, store: localStorage, fix, now: Date.now(), lastSentAt });
  if (!update) return;
  try {
    model.adapter.configure(update);
    recordPositionChange();
  } catch {
    // Tries again on a later pass.
  }
}

// ---- The General page ----

/** The draft as the form now shows it. Sections the device doesn't report stay out of it. */
function readForm(): SettingsDraft {
  const model = current();
  const { draft } = model;
  return {
    label: input('label').value,
    region: select('region').value,
    ...(draft.radio
      ? {
          radio: {
            mode: select('radio-mode').value as RadioDraft['mode'],
            level: select('radio-power').value as RadioDraft['level'],
            boost: input('radio-boost').checked,
            relay: input('radio-relay').checked,
            preset: select('radio-preset').value as RadioDraft['preset'],
          },
        }
      : {}),
    ...(draft.position
      ? {
          position: {
            choice: select('position-mode').value as PositionChoice,
            share: input('position-share').checked,
            latitude: input('position-latitude').value,
            longitude: input('position-longitude').value,
            precision: Number(select('position-precision').value) as Precision,
          },
        }
      : {}),
    ...(draft.discovery
      ? {
          discovery: {
            beacon: input('beacon-enabled').checked,
            respond: input('respond-enabled').checked,
            interval: Number(select('beacon-interval').value),
          },
        }
      : {}),
    ...(draft.screen
      ? {
          screen: {
            timeout: Number(select('screen-timeout').value),
            wake: input('screen-wake').checked,
          },
        }
      : {}),
    ...(model.adapter.connection.supportsLed ? { led: input('screen-led').checked } : {}),
    ...(model.adapter.connection.supportsOtherNetworks
      ? { otherNetworks: input('radio-other-networks').checked }
      : {}),
  };
}

function enable(ids: string[], enabled: boolean) {
  for (const id of ids) input(id).disabled = !enabled;
}

export function renderGeneral() {
  publishPosition();
  const model = current();
  const { connection } = model.adapter;
  const { sync, capabilities } = connection;
  const ready = sync.state === 'ready';
  const blocked = connection.writeBlockReason;
  const editable = ready && !blocked && !model.pending;
  const { draft } = model;
  const changed = model.changed;

  setNotice('write-reason', ready ? (blocked ?? undefined) : undefined, 'warn');
  const gaps: string[] = [];
  if (ready) {
    if (connection.messageBlockReason) gaps.push('messaging');
    if (connection.radioBlockReason) gaps.push('radio');
    if (!connection.supportsDiscovery) gaps.push('discovery');
    if (!connection.supportsPosition) gaps.push('position');
  }
  setNotice(
    'capability-note',
    gaps.length ? `This firmware does not expose: ${gaps.join(', ')}.` : undefined,
    'warn',
  );

  // Identity.
  const region = select('region');
  showText('label', draft.label);
  region.value = draft.region;
  for (const option of region.options) {
    const mask = { UNSET: 1, US: 2, EU: 4 }[option.value];
    option.disabled = !mask || !((capabilities?.regions ?? 0) & mask);
  }
  enable(['label', 'region'], editable);
  const bytes = new TextEncoder().encode(draft.label).length;
  const maxBytes = capabilities?.maxLabelBytes ?? 64;
  text('byte-count', `Shown to other radios. ${bytes} of ${maxBytes} bytes.`);
  element('region-warning').hidden =
    !ready || !draft.radio || draft.region === 'US' || draft.region === 'UNSET';

  // A repeater sets these itself, and keeps the stored ones for when it stops being one.
  const repeater = ready && !!sync.config?.repeater;
  setNotice('general-repeater', repeater ? REPEATER_GENERAL : undefined, 'warn');

  // Radio. The mode needs the US region, and both are in this draft, so one save can set both.
  const radioBlock = connection.radioBlockReason;
  const radioEditable = editable && !radioBlock && !!draft.radio;
  if (draft.radio) {
    select('radio-mode').value = draft.radio.mode;
    select('radio-power').value = draft.radio.level;
    input('radio-boost').checked = draft.radio.boost;
    input('radio-relay').checked = draft.radio.relay;
    select('radio-preset').value = draft.radio.preset;
  }
  text(
    'radio-preset-note',
    connection.supportsPresets || !ready
      ? 'Long range reaches much farther. Fast sends about nine times quicker. Radios hear each other only on the same setting.'
      : 'This firmware only has Fast. Radios on Long range cannot hear it until it is updated.',
  );
  setNotice(
    'radio-range-warning',
    ready ? rangeWarnings(draft, model.saved).join(' ') || undefined : undefined,
    'warn',
  );
  input('radio-other-networks').checked = draft.otherNetworks ?? false;
  element('radio-other-networks-row').hidden = !connection.supportsOtherNetworks;
  setNotice(
    'radio-other-networks-warning',
    ready && connection.supportsOtherNetworks && draft.otherNetworks
      ? (otherNetworksIdle(connection, draft.radio) ?? OTHER_NETWORKS_WARNING)
      : undefined,
    'warn',
  );
  element('radio-boost-row').hidden = !connection.supportsTxBoost;
  setNotice(
    'radio-support',
    !ready
      ? undefined
      : radioBlock && radioBlock !== blocked
        ? radioBlock
        : draft.radio && draft.region !== 'US'
          ? 'The radio only runs in the US region. Choose US in Identity above, then a mode here.'
          : undefined,
    'warn',
  );
  enable(['radio-power', 'radio-boost', 'radio-relay'], radioEditable && !repeater);
  enable(['radio-other-networks'], radioEditable && !repeater && connection.supportsOtherNetworks);
  enable(['radio-preset'], radioEditable && connection.supportsPresets);
  enable(['radio-mode'], radioEditable && !repeater && draft.region === 'US');

  // Position.
  const position = draft.position;
  const positionEditable = editable && !repeater && connection.supportsPosition && !!position;
  if (position) {
    select('position-mode').value = position.choice;
    input('position-share').checked = position.share;
    select('position-precision').value = String(position.precision ?? 0);
    showText('position-latitude', position.latitude);
    showText('position-longitude', position.longitude);
  }
  setNotice(
    'position-support',
    ready && !connection.supportsPosition
      ? "This firmware doesn't support saved positions."
      : undefined,
    'warn',
  );
  const choice = position?.choice ?? 'off';
  element('position-browser').hidden = choice !== 'browser';
  element('fixed-position-fields').hidden = choice !== 'fixed';
  element('position-warning').hidden = choice === 'off';
  element('position-precision-field').hidden = !(
    choice === 'browser' ||
    (choice === 'fixed' && position?.share)
  );
  const team = teamOnAir();
  text(
    'position-warning-text',
    team
      ? `Everyone on ${team} can see this position, and may keep it after you stop.`
      : 'In Open mode, anyone in range can see this position, and may keep it after you stop.',
  );
  text(
    'position-last-sent',
    model.followsBrowser && lastSentAt ? `Last sent to the radio ${formatAgo(lastSentAt)}.` : '',
  );
  const discovery = draft.discovery;
  element('position-beacon-off').hidden = !discovery || discovery.beacon;
  text(
    'position-beacon-slow',
    discovery?.beacon && discovery.interval > 60
      ? `Announcing every ${Math.round(discovery.interval / 60)} min. Set Discovery below to 1 min for the closest tracking.`
      : '',
  );
  enable(
    [
      'position-mode',
      'position-precision',
      'position-share',
      'position-latitude',
      'position-longitude',
      'position-fill',
    ],
    positionEditable,
  );

  // Discovery.
  text(
    'discovery-beacon-help',
    team
      ? `Sends its name and any position on a timer. Everyone on ${team} can read them, and nobody outside it.`
      : 'Sends its name and any position on a timer. Anyone in range can read them.',
  );
  text(
    'discovery-respond-help',
    team
      ? `Answers when someone on ${team} asks who is in range.`
      : 'Answers anyone who asks who is in range, and range tests from strangers. People you have written with can always test the range.',
  );
  if (discovery) {
    input('beacon-enabled').checked = discovery.beacon;
    input('respond-enabled').checked = discovery.respond;
    keepCustomOption(
      select('beacon-interval'),
      String(discovery.interval),
      `${discovery.interval} s`,
    );
  }
  setNotice(
    'discovery-panel-support',
    ready && !connection.supportsDiscovery ? "This firmware doesn't support discovery." : undefined,
    'warn',
  );
  enable(
    ['beacon-enabled', 'respond-enabled', 'beacon-interval'],
    editable && !repeater && connection.supportsDiscovery && !!discovery,
  );

  // Screen and light.
  const screen = draft.screen;
  if (screen) {
    keepCustomOption(select('screen-timeout'), String(screen.timeout), `${screen.timeout} s`);
    input('screen-wake').checked = screen.wake;
  }
  input('screen-led').checked = draft.led ?? false;
  element('screen-led-row').hidden = !connection.supportsLed;
  setNotice(
    'screen-support',
    ready && !connection.supportsScreen
      ? "This firmware doesn't support screen settings."
      : undefined,
    'warn',
  );
  const screenEditable = editable && connection.supportsScreen && !!screen;
  enable(['screen-timeout'], screenEditable);
  enable(['screen-wake'], screenEditable && !repeater);
  enable(['screen-led'], editable && connection.supportsLed);

  // What is pending, and what the last save did.
  for (const mark of document.querySelectorAll<HTMLElement>('[data-edited]'))
    mark.hidden = !changed.includes(mark.dataset.edited as Section);
  for (const jump of document.querySelectorAll<HTMLElement>('[data-section-target]'))
    jump.classList.toggle('is-edited', changed.includes(jump.dataset.sectionTarget as Section));
  const stale = model.dirty && model.stale;
  const problem = model.dirty ? draftProblem(draft, maxBytes) : undefined;
  if (saveResult?.tone === 'good' && Date.now() > saveResult.until) saveResult = undefined;
  const [status, tone]: [string, 'good' | 'warn' | 'bad'] = !ready
    ? ['Connect a radio to change its settings.', 'warn']
    : model.pending
      ? ['Saving to the radio…', 'warn']
      : stale
        ? [
            "The radio's settings changed while you were editing. Discard to load the latest.",
            'warn',
          ]
        : problem
          ? [problem, 'bad']
          : model.dirty
            ? [
                `Not saved yet: ${changed.map(section => SECTION_LABELS[section]).join(', ')}.`,
                'warn',
              ]
            : saveResult
              ? [saveResult.text, saveResult.tone]
              : ['Everything on this page is saved on the radio.', 'good'];
  setNotice('save-status', status, tone);
  element<HTMLButtonElement>('save').disabled = !editable || !model.dirty || stale || !!problem;
  element<HTMLButtonElement>('reset').disabled = !ready || model.pending || !model.dirty;
  element<HTMLButtonElement>('export-settings').disabled = !ready;
}

const savedResult = () =>
  ({ tone: 'good', text: 'Saved to the radio.', until: Date.now() + SAVED_NOTE_MS }) as const;

/** A save whose link dropped has been settled since, so the page stops saying it is unsure. */
export function settleLateSave(outcome: SaveOutcome) {
  if (saveResult?.text !== LINK_LOST_MESSAGE) return false;
  saveResult =
    outcome === 'committed'
      ? savedResult()
      : { tone: 'bad', text: settledMessage[outcome as keyof typeof settledMessage], until: 0 };
  return true;
}

async function saveGeneral() {
  const model = current();
  const fault = select('fault');
  saveResult = undefined;
  setNotice('position-error', undefined);
  try {
    clearError();
    if (mode.value === 'demo') demo.nextFault = fault.value as FieldDevice['nextFault'];
    const saving = saveDraft(model, localStorage);
    fault.value = 'none';
    render();
    const outcome = await saving;
    saveResult =
      outcome === 'committed'
        ? savedResult()
        : {
            tone: 'bad',
            text:
              outcome === 'unknown' && model.history.length
                ? LINK_LOST_MESSAGE
                : settledMessage[outcome],
            until: 0,
          };
  } catch (error) {
    saveResult = { tone: 'bad', text: message(error), until: 0 };
  }
  render();
}

// ---- Bluetooth pairing ----

const PAIRING_MESSAGES: Record<string, string> = {
  open: 'Pairing is open.',
  passkey: 'Enter this passkey on the phone or computer you are pairing:',
  full: "Four devices are already paired. Hold the radio's button for 15 seconds to forget them.",
  paired: 'Paired.',
  failed: 'Pairing failed. Start pairing to try again.',
  forgotten: 'All paired devices were forgotten.',
  unavailable: 'Bluetooth is not available on this radio right now.',
  refused: 'The radio refused. Pairing can only be started over USB.',
};
export function renderBluetooth() {
  const connection = current().adapter.connection,
    ready = connection.sync.state === 'ready';
  const usb = mode.value === 'demo' || openLink.transport === 'usb';
  const can = ready && usb && connection.supportsPairing;
  // Stops polling, and forgets any passkey in memory, when the page is closed.
  if (ready) connection.watchPairing(can && isShowing('bluetooth'));
  const pairing = can ? connection.pairing : undefined;
  setNotice(
    'pairing-support',
    !ready
      ? 'Connect over USB to start pairing here.'
      : !usb
        ? "Connected over Bluetooth. Pairing another device needs USB or the radio's button."
        : !connection.supportsPairing
          ? "Update this radio's firmware to start pairing here."
          : undefined,
    'warn',
  );
  const state = pairing ? PAIRING_MESSAGES[pairing.state] : undefined;
  element('pairing-state').hidden = !state;
  text('pairing-message', state ?? '');
  const passkey = element('pairing-passkey');
  passkey.hidden = pairing?.passkey === undefined;
  passkey.textContent =
    pairing?.passkey === undefined ? '' : String(pairing.passkey).padStart(6, '0');
  text(
    'pairing-detail',
    pairing?.name
      ? `Radio name: ${pairing.name} · closes in ${pairing.seconds} s · ${pairing.bonds} of 4 paired`
      : pairing
        ? `${pairing.bonds} of 4 paired`
        : '',
  );
  const open = pairing?.state === 'open' || pairing?.state === 'passkey';
  element<HTMLButtonElement>('pairing-start').disabled = !can || open;
  element<HTMLButtonElement>('pairing-browser').disabled = !bluetooth || !open || pairingBrowser;
  if (!bluetooth) text('pairing-browser-status', bluetoothHelp);
}
let pairingBrowser = false;
async function pairThisBrowser() {
  pairingBrowser = true;
  text('pairing-browser-status', 'Choose the radio, then type the passkey when asked.');
  render();
  try {
    await pairBleDevice(await chooseBleDevice(bluetooth!));
    text(
      'pairing-browser-status',
      'This browser is paired. Disconnect USB, then connect over Bluetooth.',
    );
  } catch (error) {
    text('pairing-browser-status', `Not paired: ${bluetoothProblem(error)}`);
  } finally {
    pairingBrowser = false;
    render();
  }
}

export function initSettings() {
  onLocalAppStop(() => wantLocation('device', false));
  // Unsaved edits stay when you leave General; only a passing problem is cleared.
  onPageChange(left => {
    if (left === 'general') setNotice('position-error', undefined);
  });

  const form = element<HTMLFormElement>('configuration');
  const edit = () => {
    current().edit(readForm());
    saveResult = undefined;
    render();
  };
  form.addEventListener('input', edit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void saveGeneral();
  });
  element('reset').addEventListener('click', () => {
    saveResult = undefined;
    setNotice('position-error', undefined);
    try {
      current().reset();
      clearError();
    } catch (error) {
      showError(error);
    }
    render();
  });
  for (const jump of document.querySelectorAll<HTMLElement>('[data-section-target]'))
    jump.addEventListener('click', () =>
      element(`section-${jump.dataset.sectionTarget}`).scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      }),
    );

  // Turning this on costs messages, so it asks first. Turning it off never does.
  const otherNetworks = input('radio-other-networks');
  otherNetworks.addEventListener('change', async () => {
    if (!otherNetworks.checked || current().saved.otherNetworks) return;
    const yes = await confirmSheet({
      title: 'Use Meshtastic and MeshCore on Public?',
      body: OTHER_NETWORKS_WARNING,
      confirm: 'Turn on',
    });
    if (yes) return;
    const model = current();
    model.edit({ ...model.draft, otherNetworks: false });
    render();
  });

  const positionChoice = select('position-mode');
  const fillFromBrowser = async () => {
    setNotice('position-error', undefined);
    try {
      const position = await browserFix();
      input('position-latitude').value = position.latitude.toFixed(7);
      input('position-longitude').value = position.longitude.toFixed(7);
      edit();
      return true;
    } catch (error) {
      setNotice('position-error', message(error), 'bad');
      return false;
    }
  };
  positionChoice.addEventListener('change', async () => {
    setNotice('position-error', undefined);
    if (positionChoice.value !== 'browser' || (await fillFromBrowser())) return;
    // Without a location there is nothing to follow, so the section goes back to the device's.
    const model = current();
    if (model.saved.position) model.edit({ ...model.draft, position: model.saved.position });
    render();
  });
  element('position-fill').addEventListener('click', () => void fillFromBrowser());

  for (const row of document.querySelectorAll<HTMLElement>('[data-section-open]'))
    row.addEventListener('click', () => openSection(row.dataset.sectionOpen as Section));

  element('export-settings').addEventListener('click', () => {
    const { connection } = current().adapter;
    if (connection.sync.state !== 'ready') return;
    const snapshot = {
      format: 'reaper-mesh-settings-1',
      device: connection.device,
      boot: connection.sync.boot,
      revision: connection.sync.revision,
      config: connection.sync.config,
    };
    downloadBlob(
      'reaper-mesh-settings.json',
      new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }),
    );
  });

  element('recovery-retry').addEventListener('click', () => {
    recovery.retry();
    render();
  });
  element('recovery-export').addEventListener('click', () => {
    downloadBlob(
      'reaper-mesh-recovery.json',
      new Blob([recovery.exportText()], { type: 'application/json' }),
    );
  });
  element('recovery-reset').addEventListener('click', async () => {
    const yes = await confirmSheet({
      title: 'Reset saved history?',
      body: 'This discards saved history and allocates a new agent identity. Unknown radio work is not cancelled. Export your history first if you need it. Radio owner slots are limited.',
      confirm: 'Reset',
      danger: true,
    });
    if (!yes) return;
    try {
      recovery.reset();
      const { onReceive } = models.usb.adapter;
      models.usb = new ConfigModel(new SerialAdapter(recovery.connection));
      models.usb.adapter.onReceive = onReceive;
      invalidateThread();
      clearError();
      render();
    } catch (error) {
      showError(error);
    }
  });

  element('pairing-start').addEventListener('click', () => {
    try {
      clearError();
      current().adapter.openPairing();
    } catch (error) {
      showError(error);
    }
    render();
  });
  element('pairing-browser').addEventListener('click', () => void pairThisBrowser());
}
