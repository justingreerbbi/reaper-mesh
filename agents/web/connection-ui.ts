// The connect screen and the session, including rejoining and reconnecting.
import type { SerialPortLike } from '../../packages/agent-core/serial.ts';
import { BlePort, chooseBleDevice, type BleDevice } from '../../packages/agent-core/ble.ts';
import type { ConfigModel } from './model.ts';
import {
  app,
  bluetooth,
  bluetoothHelp,
  bluetoothProblem,
  clearError,
  current,
  currentError,
  demo,
  mode,
  models,
  openLink,
  preferences,
  recovery,
  render,
  showError,
} from './app-state.ts';
import { element, text } from './dom.ts';
import { drawDeviceArt } from './device-art.ts';
import { messagesModeChanged, setConnectAction } from './messages-ui.ts';
import { fieldMap, setSelectedNode } from './map-ui.ts';
import { onLocalAppStop } from './access-ui.ts';
import { icon, setNotice } from './ui.ts';
import { formatAgo } from './geo.ts';
import { gpsPort, setRadioPortSource } from './gps.ts';
import { setSignalsRadioPortSource, signalsPort, signalsProblem } from './signals.ts';
import { connectSignalsFromClick } from './signals-ui.ts';
import { setView } from './nav.ts';
import {
  forgetDevice,
  readDevices,
  rememberDevice,
  type RememberedDevice,
} from './remembered-devices.ts';

type UsbPort = SerialPortLike & { getInfo?(): { usbVendorId?: number; usbProductId?: number } };
type SerialApi = EventTarget & {
  requestPort(): Promise<UsbPort>;
  getPorts?(): Promise<UsbPort[]>;
};
type BluetoothDevices = { getDevices?(): Promise<(BleDevice & { id?: string })[]> };
// Its own narrow type, independent of the global Web Serial typings that esptool-js pulls in.
const serial = (navigator as unknown as { serial?: SerialApi }).serial;

/** A device the user wants to stay connected to, and how to reach it again. */
type Target =
  | {
      kind: 'usb';
      port: UsbPort;
      /** The device ID this has to turn out to be. Unset when the person picked the port. */
      expect?: string;
      label?: string;
      /** Other ports that could be that device, tried in turn. */
      others?: UsbPort[];
      quiet?: boolean;
    }
  | { kind: 'ble'; device: BleDevice & { id?: string } }
  | { kind: 'demo' };

const RECONNECT_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];

const readOnly = element<HTMLInputElement>('read-only');
const sheet = element<HTMLDialogElement>('connecting-sheet');

let wanted: Target | undefined;
/** The link has been up at least once, so a lost link stays in the app and reconnects. */
let everReady = false;
/** Looking at saved messages and the map with no device. */
let browsing = false;
let busy = false;
let attempt = 0;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let rememberedSignature = '';
let devicesSignature = '';
let connectProblem = '';
/** The problem the user closed, which stays closed until there is a different one. */
let dismissedProblem = '';
/**
 * Which device each port turned out to be. Boards with the same USB chip look alike until they
 * answer, and opening a port can restart its board, so the wrong one is opened once at most.
 */
const portDevices = new WeakMap<UsbPort, string>();
/** While reconnecting, the only board found was a different one. */
let otherBoard = false;
const NO_ANSWER =
  "The board didn't answer. It may not have Reaper Mesh firmware yet, or it may need unplugging and plugging back in.";
/** The browser's Bluetooth chooser is open, which is when the pairing steps are needed. */
let choosing = false;

export type LinkState = 'idle' | 'connecting' | 'negotiating' | 'ready' | 'lost';
export function linkState(): LinkState {
  const { adapter } = current();
  if (adapter.active && adapter.connection.sync.state === 'ready') return 'ready';
  if (busy) return 'connecting';
  if (adapter.active) return 'negotiating';
  return wanted && everReady ? 'lost' : 'idle';
}
export const inSession = () => browsing || (!!wanted && everReady);
export const hasDevice = () => !!wanted;
export const isBrowsing = () => browsing;
/** Back in the app without a device, as before a reload. */
export function resumeBrowsing() {
  browsing = true;
}

function modelFor(target: Target): ConfigModel {
  return target.kind === 'demo' ? models.demo : models.usb;
}

function useSource(target: Target) {
  const source = target.kind === 'demo' ? 'demo' : 'usb';
  if (mode.value !== source) {
    messagesModeChanged();
    mode.value = source;
    setSelectedNode('');
  }
  openLink.transport = target.kind === 'ble' ? 'ble' : 'usb';
}

async function attemptConnect(target: Target, quiet: boolean) {
  // A second click, or a click while a remembered device is connecting on its own.
  if (busy || (wanted && modelFor(wanted).adapter.active)) return;
  const token = ++attempt;
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  wanted = target;
  if (target.kind === 'usb') target.quiet = quiet;
  useSource(target);
  busy = true;
  connectProblem = '';
  if (!quiet) clearError();
  render();
  const model = modelFor(target);
  try {
    let port: SerialPortLike;
    if (target.kind === 'demo') {
      demo.readOnly = readOnly.checked;
      port = demo.createPort();
    } else if (target.kind === 'ble') port = new BlePort(target.device);
    else port = target.port;
    await model.adapter.connect(port, crypto.randomUUID());
  } catch (error) {
    if (token === attempt && !everReady && !nextPort(target)) {
      wanted = undefined;
      if (!quiet)
        connectProblem = String(
          target.kind === 'ble'
            ? bluetoothProblem(error)
            : /already open|Failed to open|InvalidState/i.test(String(error))
              ? "Couldn't open the USB port. Close the installer or any other app using the board, then try again."
              : error instanceof Error
                ? error.message
                : error,
        );
    }
  } finally {
    if (token === attempt) {
      busy = false;
      render();
      fieldMap.invalidate();
    }
  }
}

/**
 * The ports that could be this device, the likeliest first. USB adapters can come back as a new
 * port object after being unplugged, so the chip is matched and the device's own ID settles it.
 */
async function findUsbPorts(
  known: { usbVendorId?: number; usbProductId?: number } | undefined,
  device: string | undefined,
) {
  const ports = (await serial?.getPorts?.()) ?? [];
  // A USB GPS can use the same USB serial chip as a board; the signals add-on has its own port.
  const gps = gpsPort();
  const signals = signalsPort();
  const matching = ports.filter(port => {
    if ((port as unknown) === gps || (port as unknown) === signals) return false;
    const seen = portDevices.get(port);
    if (device && seen && seen !== device) return false;
    const info = port.getInfo?.();
    return (
      info && info.usbVendorId === known?.usbVendorId && info.usbProductId === known?.usbProductId
    );
  });
  const likelihood = (port: UsbPort) => (device && portDevices.get(port) === device ? 0 : 1);
  return matching.sort((a, b) => likelihood(a) - likelihood(b));
}

/** Moves on to the next port that could be the wanted device. Returns false when none is left. */
function nextPort(target: Target) {
  if (target.kind !== 'usb') return false;
  const port = target.others?.shift();
  if (!port) return false;
  target.port = port;
  // After this turn, so the attempt that just ended finishes tidying up first. Still busy until
  // then, so a redraw in between doesn't move on again.
  const token = ++attempt;
  busy = true;
  setTimeout(() => {
    if (token !== attempt) return;
    busy = false;
    void attemptConnect(target, !!target.quiet);
  });
  return true;
}

/** The board that answered is not the one asked for. Nothing was sent to it but the greeting. */
async function leaveWrongBoard(target: Target & { kind: 'usb' }) {
  const token = ++attempt;
  busy = true;
  try {
    await models.usb.adapter.disconnect();
  } catch {
    // The adapter reports a port it couldn't close.
  }
  if (token !== attempt) return;
  busy = false;
  if (nextPort(target)) return;
  otherBoard = everReady;
  if (!everReady) {
    wanted = undefined;
    if (!target.quiet)
      connectProblem = `${target.label ?? 'That device'} isn't plugged in, but another board like it is. Plug it in, or choose Connect over USB to use the other board.`;
  }
  render();
}

function scheduleReconnect() {
  if (reconnectTimer || !wanted) return;
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => void reconnect(), delay);
}

async function reconnect() {
  reconnectTimer = undefined;
  const target = wanted;
  if (!target || current().adapter.active || busy) return;
  if (target.kind === 'usb') {
    const ports = await findUsbPorts(target.port.getInfo?.(), target.expect);
    if (wanted !== target || busy) return;
    // The same port comes first while it is still there.
    const same = ports.indexOf(target.port);
    if (same > 0) ports.unshift(...ports.splice(same, 1));
    const [port, ...others] = ports;
    if (!port) return scheduleReconnect();
    target.port = port;
    target.others = others;
  }
  // Never replays anything: the session only queries outcomes it isn't sure of.
  await attemptConnect(target, true);
}

/** Ends the session and returns to the connect screen. */
export async function endSession() {
  ++attempt;
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  wanted = undefined;
  everReady = false;
  busy = false;
  browsing = false;
  reconnectAttempt = 0;
  otherBoard = false;
  rememberedSignature = '';
  connectProblem = '';
  clearError();
  try {
    await current().adapter.disconnect();
  } catch (e) {
    showError(e);
  }
  setSelectedNode('');
  render();
}

async function connectUsb(known?: RememberedDevice) {
  try {
    const [port, ...others] = known ? await findUsbPorts(known, known.id) : [];
    if (known && port) {
      const label = deviceTitle(known);
      await attemptConnect({ kind: 'usb', port, others, expect: known.id, label }, false);
    } else await attemptConnect({ kind: 'usb', port: await serial!.requestPort() }, false);
  } catch (error) {
    // Closing the browser's chooser isn't a problem to report.
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) {
      connectProblem = error instanceof Error ? error.message : String(error);
      render();
    }
  }
}

async function connectBluetooth(known?: RememberedDevice) {
  try {
    const granted = known?.bluetoothId
      ? await (bluetooth as unknown as BluetoothDevices).getDevices?.()
      : undefined;
    let device = granted?.find(row => row.id === known!.bluetoothId);
    if (!device) {
      choosing = true;
      render();
      device = (await chooseBleDevice(bluetooth!)) as BleDevice & { id?: string };
      choosing = false;
    }
    await attemptConnect({ kind: 'ble', device }, false);
  } catch (error) {
    choosing = false;
    if (!(error instanceof DOMException && error.name === 'NotFoundError'))
      connectProblem = bluetoothProblem(error);
    render();
  }
}

function connectKnown(known: RememberedDevice) {
  if (known.kind === 'simulated') return void attemptConnect({ kind: 'demo' }, false);
  if (known.kind === 'bluetooth') return void connectBluetooth(known);
  void connectUsb(known);
}

/** Checks for the last device on load. Never prompts, so a first visit arrives at Connect cleanly. */
export async function connectOnLoad() {
  if (!preferences.connectOnLoad || !recovery.writable) return;
  const last = readDevices(localStorage)[0];
  if (!last) return;
  if (last.kind === 'simulated') return void attemptConnect({ kind: 'demo' }, true);
  if (last.kind === 'usb') {
    const [port, ...others] = await findUsbPorts(last, last.id);
    const label = deviceTitle(last);
    if (port) await attemptConnect({ kind: 'usb', port, others, expect: last.id, label }, true);
    return;
  }
  const granted = await (bluetooth as unknown as BluetoothDevices | undefined)?.getDevices?.();
  const device = granted?.find(row => row.id === last.bluetoothId);
  if (device) await attemptConnect({ kind: 'ble', device }, true);
}

function rememberCurrent() {
  const { connection } = current().adapter;
  if (!wanted || !connection.device) return;
  const name = connection.sync.config?.label;
  const signature = `${connection.device}|${name}|${wanted.kind}`;
  if (signature === rememberedSignature) return;
  rememberedSignature = signature;
  const usb = wanted.kind === 'usb' ? wanted.port.getInfo?.() : undefined;
  try {
    rememberDevice(localStorage, {
      id: connection.device,
      kind: wanted.kind === 'demo' ? 'simulated' : wanted.kind === 'ble' ? 'bluetooth' : 'usb',
      ...(name ? { label: name } : {}),
      ...(wanted.kind === 'ble' && wanted.device.id ? { bluetoothId: wanted.device.id } : {}),
      ...(usb?.usbVendorId !== undefined ? { usbVendorId: usb.usbVendorId } : {}),
      ...(usb?.usbProductId !== undefined ? { usbProductId: usb.usbProductId } : {}),
      lastConnectedAt: Date.now(),
    });
  } catch {
    // Only means this device won't be listed next time.
  }
}

function deviceTitle(row: RememberedDevice) {
  return row.label || (row.kind === 'simulated' ? 'Simulated device' : 'Reaper device');
}
const KIND_LABELS = { usb: 'USB', bluetooth: 'Bluetooth', simulated: 'Simulated' };

/** Lists remembered devices on the connect screen and in This app. */
function renderDevices() {
  const devices = readDevices(localStorage);
  const signature = JSON.stringify([devices, Math.floor(Date.now() / 60000)]);
  if (signature === devicesSignature) return;
  devicesSignature = signature;
  element('connect-devices-section').hidden = devices.length === 0;
  element('connect-devices').replaceChildren(
    ...devices.map(row => {
      const wrap = document.createElement('div');
      wrap.className = 'device-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'row-button';
      button.setAttribute('aria-label', `Connect to ${deviceTitle(row)}`);
      const textBox = document.createElement('span');
      textBox.className = 'row-text';
      const title = document.createElement('strong');
      title.textContent = deviceTitle(row);
      const detail = document.createElement('small');
      detail.textContent = `${KIND_LABELS[row.kind]} · last connected ${formatAgo(row.lastConnectedAt)}`;
      textBox.append(title, detail);
      button.append(icon('radio'), textBox);
      button.addEventListener('click', () => connectKnown(row));
      const forget = document.createElement('button');
      forget.type = 'button';
      forget.className = 'round compact';
      forget.setAttribute('aria-label', `Forget ${deviceTitle(row)}`);
      forget.title = 'Forget';
      forget.append(icon('trash-2'));
      forget.addEventListener('click', () => {
        forgetDevice(localStorage, row.id);
        devicesSignature = '';
        render();
      });
      wrap.append(button, forget);
      return wrap;
    }),
  );
  const list = element('app-devices');
  list.replaceChildren(
    ...devices.map(row => {
      const wrap = document.createElement('div');
      wrap.className = 'device-row';
      const textBox = document.createElement('div');
      textBox.className = 'grow';
      const title = document.createElement('div');
      title.textContent = deviceTitle(row);
      const detail = document.createElement('small');
      detail.className = 'muted';
      detail.textContent = `Last connected ${formatAgo(row.lastConnectedAt)}`;
      textBox.append(title, detail);
      const forget = document.createElement('button');
      forget.type = 'button';
      forget.className = 'compact';
      forget.textContent = 'Forget';
      forget.addEventListener('click', () => {
        forgetDevice(localStorage, row.id);
        devicesSignature = '';
        render();
      });
      wrap.append(textBox, forget);
      return wrap;
    }),
  );
  if (!devices.length) {
    const none = document.createElement('small');
    none.className = 'muted';
    none.textContent = 'None yet.';
    list.append(none);
  }
}

function renderConnectScreen() {
  const usbMissing = !serial;
  const bluetoothMissing = !bluetooth;
  const insecure = !isSecureContext;
  element<HTMLButtonElement>('connect-usb').disabled = usbMissing || insecure || !recovery.writable;
  element<HTMLButtonElement>('connect-ble').disabled =
    bluetoothMissing || insecure || !recovery.writable;
  setNotice(
    'connect-support',
    !recovery.writable
      ? recovery.damaged
        ? "This browser's saved device history can't be read, so connecting is off. Choose Open without a device, then Device, Storage, to export a copy and reset it."
        : recovery.unlockable
          ? "This browser can't protect its saved history, so connecting is off. Use Chrome or Edge on a desktop."
          : 'Reaper Mesh is open in another tab. Close that tab and reload to connect here.'
      : insecure
        ? 'USB and Bluetooth need HTTPS or localhost.'
        : usbMissing && bluetoothMissing
          ? 'This browser has no USB or Bluetooth access. Use Chrome or Edge on a desktop.'
          : bluetoothMissing
            ? bluetoothHelp
            : usbMissing
              ? 'This browser has no USB access. Use Chrome or Edge on a desktop for USB.'
              : undefined,
    'bad',
  );
  const { connection } = models[mode.value].adapter;
  const problem = connectProblem || connection.error || '';
  if (!problem) dismissedProblem = '';
  element('connect-error').hidden = !problem || problem === dismissedProblem;
  text('connect-error-text', problem);
  element('connect-error-install').hidden = problem !== NO_ANSWER;
  // Someone with a device already only needs these while looking for another.
  element('connect-pairing').hidden = !choosing && readDevices(localStorage).length > 0;
  drawDeviceArt(element('connect-art'), 'REAPER', 'Waiting', false);
}

function renderConnectingSheet(state: LinkState) {
  const show = (state === 'connecting' || state === 'negotiating') && !everReady;
  if (show && !sheet.open) sheet.showModal();
  if (!show && sheet.open) sheet.close();
  if (!show) return;
  const ble = openLink.transport === 'ble' && mode.value !== 'demo';
  text(
    'connecting-title',
    state === 'negotiating' ? 'Starting session' : ble ? 'Securing the link' : 'Connecting',
  );
  text(
    'connecting-text',
    state === 'negotiating'
      ? 'Stay close to your device.'
      : ble
        ? 'If your browser asks for a passkey, type the 6 digits shown on the device screen. A paired device skips this.'
        : 'Opening the port. This can restart the board.',
  );
}

export function renderConnection(model: ConfigModel, active: boolean, cleanupError?: string) {
  const { connection } = model.adapter;
  const answered = ['synchronizing', 'ready'].includes(connection.sync.state);
  if (wanted?.kind === 'usb' && !busy && answered && connection.device) {
    portDevices.set(wanted.port, connection.device);
    if (wanted.expect && wanted.expect !== connection.device) void leaveWrongBoard(wanted);
    else wanted.expect = connection.device; // Reconnecting must find this same board.
  }
  const ready = connection.sync.state === 'ready' && !busy;

  if (wanted && ready) {
    if (!everReady) {
      everReady = true;
      browsing = false;
    }
    reconnectAttempt = 0;
    otherBoard = false;
    rememberCurrent();
  }
  // Whatever closed the link, the session decides here whether to keep trying.
  if (wanted && !busy && !active) {
    if (everReady) {
      if (!nextPort(wanted)) scheduleReconnect();
    } else if (!nextPort(wanted)) {
      if (wanted.kind === 'usb' && connection.error === 'connection timed out')
        connectProblem = NO_ANSWER;
      wanted = undefined;
    }
  }
  const state = linkState();
  app.dataset.session = inSession() ? 'in' : 'out';
  element('rail-status').dataset.tone =
    state === 'ready' ? 'good' : state === 'lost' ? 'bad' : state === 'idle' ? 'muted' : 'warn';
  element('link-banner').hidden = !wanted || !everReady || state === 'ready';
  text(
    'link-banner-text',
    state !== 'lost'
      ? 'Reconnecting'
      : otherBoard
        ? 'Link lost. Another board is plugged in. Disconnect to use it'
        : 'Link lost. Reconnecting',
  );
  renderConnectingSheet(state);
  renderConnectScreen();
  renderDevices();

  // A cleanup problem matters only while it holds the port; a lost link is shown by the banner.
  const message = (active ? cleanupError : '') || currentError();
  text('error', message);
  element('toast').hidden = !message;
  text(
    'recovery-status',
    recovery.connection.recoveryError ??
      'Device history is saved in this browser before commands are sent.',
  );
  element<HTMLButtonElement>('recovery-reset').disabled = busy || models.usb.adapter.active;
  element('simulation').hidden = mode.value !== 'demo';
  element<HTMLButtonElement>('reboot').disabled = busy;
  element<HTMLButtonElement>('sim-drop').disabled = !active;
  readOnly.disabled = active || busy;
}

export function initConnection() {
  setRadioPortSource(() =>
    wanted?.kind === 'usb' ? (wanted.port as unknown as SerialPort) : undefined,
  );
  setSignalsRadioPortSource(() => (wanted?.kind === 'usb' ? wanted.port : undefined));
  setConnectAction(() => {
    browsing = false;
    render();
  });
  element('connect-usb').addEventListener('click', () => void connectUsb());
  element('connect-ble').addEventListener('click', () => void connectBluetooth());
  element('connect-sim').addEventListener(
    'click',
    () => void attemptConnect({ kind: 'demo' }, false),
  );
  element('connect-browse').addEventListener('click', () => {
    browsing = true;
    connectProblem = '';
    render();
    fieldMap.invalidate();
  });
  // For someone with only the signals add-on: open the app without a radio, on the Signals tab.
  element('connect-signals').addEventListener('click', async () => {
    if (!(await connectSignalsFromClick())) {
      connectProblem = signalsProblem();
      return render();
    }
    browsing = true;
    connectProblem = '';
    setView('signals');
    render();
    fieldMap.invalidate();
  });
  element('connect-error-close').addEventListener('click', () => {
    dismissedProblem = connectProblem || current().adapter.connection.error || '';
    render();
  });
  element('connecting-cancel').addEventListener('click', () => void endSession());
  sheet.addEventListener('cancel', event => {
    event.preventDefault();
    void endSession();
  });
  element('link-banner-disconnect').addEventListener('click', () => void endSession());
  element('toast-close').addEventListener('click', () => {
    clearError();
    render();
  });
  // Whatever is plugged into a port next may be another board.
  serial?.addEventListener('disconnect', event => {
    portDevices.delete(event.target as unknown as UsbPort);
    otherBoard = false;
  });
  serial?.addEventListener('connect', () => {
    // Plugged back in: no need to wait out the backoff.
    if (wanted?.kind === 'usb' && everReady && !current().adapter.active) void reconnect();
  });
  onLocalAppStop(() => {
    ++attempt;
    clearTimeout(reconnectTimer);
    wanted = undefined;
  });
  element('reboot').addEventListener('click', () => {
    demo.reboot();
    render();
  });
  element('sim-drop').addEventListener('click', () => {
    demo.drop();
    render();
  });
}
