// Shared web agent state: device models, the recovery journal, local message and
// encryption stores, preferences, the current error message and the render hook.
import type { BleBluetooth } from '../../packages/agent-core/ble.ts';
import { ChannelKeys } from '../../packages/agent-core/channel-keys.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import type { Config } from '../../packages/agent-core/sync.ts';
import { pathName } from '../../packages/agent-core/route-path.ts';
import { PrivateLocations } from '../../packages/agent-core/private-location.ts';
import { Reactions } from '../../packages/agent-core/reactions.ts';
import { PrivateMessages } from '../../packages/agent-core/private-messages.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';
import { PrivatePeers } from '../../packages/simulator/private-peers.ts';
import { ConfigModel } from './model.ts';
import { BrowserRecovery } from './recovery.ts';
import { MessageState } from './message-state.ts';
import { AppAccess } from './app-access.ts';
import { EncryptionVault } from './encryption.ts';
import { KeyTimes } from './key-times.ts';
import { MemoryPrivateStore, PrivateVault, sodiumPrimitives } from './private-crypto.ts';
import { NodeCache } from './node-cache.ts';
import { SealedStorage } from './sealed-storage.ts';
import { TrackStore } from './track-store.ts';
import { hmacSha256 } from './team.ts';
import { readPreferences, writePreferences, type Preferences } from './preferences.ts';

/** Which model the app is showing: a real device (USB or Bluetooth), or the simulated one. */
export const mode: { value: 'usb' | 'demo' } = { value: 'usb' };
/** How the device source connects. USB and Bluetooth reach one device and share its history. */
export const openLink: { transport: 'usb' | 'ble' } = { transport: 'usb' };
/** A browser can expose the API and still have it switched off, which only shows up on use. */
export function bluetoothProblem(error: unknown) {
  const text = String(error);
  return /globally disabled/i.test(text)
    ? 'This browser has Web Bluetooth switched off. In Brave, turn on the Web Bluetooth API in brave://flags and relaunch, or use Chrome or Edge.'
    : text;
}
export const bluetooth = (navigator as Navigator & { bluetooth?: BleBluetooth }).bluetooth;
/** True in the Reaper Mesh desktop app (agents/desktop), which provides USB but not Bluetooth yet. */
export const desktopApp = '__TAURI__' in window;
export const bluetoothHelp = desktopApp
  ? 'The desktop app connects over USB. Bluetooth is not in it yet; for Bluetooth, use the web portal in Chrome or Edge.'
  : 'This browser has no Web Bluetooth. Chrome and Edge include it; in Brave it may need turning on in brave://flags. Safari does not support it.';
export const app = document.querySelector('.app') as HTMLElement;

export const demo = new FieldDevice();
demo.signPath = (pathKey, node) => pathName(hmacSha256, pathKey, node);
export const demoPeople = new PrivatePeers(demo, sodiumPrimitives);
export let recovery: BrowserRecovery;
try {
  recovery = await BrowserRecovery.open(localStorage, navigator.locks);
} catch (error) {
  recovery = BrowserRecovery.unavailable(`Recovery storage unavailable: ${String(error)}`);
}
export const models = {
  demo: new ConfigModel(),
  usb: new ConfigModel(new SerialAdapter(recovery.connection)),
};
export let messageState: MessageState | undefined,
  messageStateError = '';
try {
  messageState = new MessageState(localStorage, () => recovery.writable);
} catch (e) {
  messageStateError = `Message management unavailable: ${String(e)}`;
}
export let encryption: EncryptionVault | undefined,
  encryptionError = '';
try {
  encryption = new EncryptionVault(localStorage, () => recovery.writable);
} catch (e) {
  encryptionError = `Encryption state unavailable: ${String(e)}`;
}
export const keyTimes = new KeyTimes(localStorage, () => recovery.writable);
/** Private message keys (D73). They follow the app PIN, in storage of their own. */
export const privateVault = new PrivateVault(localStorage, () => recovery.writable);
/** Places are kept behind the app PIN as well, when there is one (D82). */
export const placeStorage = new SealedStorage(localStorage, privateVault);
/** The demo's keys are made up again each time, and never mix with real ones. */
const privateMessages = {
  demo: new PrivateMessages(
    sodiumPrimitives,
    new MemoryPrivateStore(() => encryption?.unlocked ?? false),
  ),
  usb: new PrivateMessages(sodiumPrimitives, privateVault),
};
/** Positions shared privately, both ways (D76). */
export const privateLocations = {
  demo: new PrivateLocations(new MemoryPrivateStore(() => encryption?.unlocked ?? false)),
  usb: new PrivateLocations(privateVault),
};
/** Reactions to messages (D84). */
export const reactions = {
  demo: new Reactions(
    sodiumPrimitives.hash,
    new MemoryPrivateStore(() => encryption?.unlocked ?? false),
  ),
  usb: new Reactions(sodiumPrimitives.hash, privateVault),
};
export const access = encryption
  ? new AppAccess(encryption, localStorage, Date.now, privateVault)
  : undefined;
/** Getting the keys that signatures on private channels are checked with (D79). */
const channelKeys = {
  demo: new ChannelKeys(sodiumPrimitives, privateMessages.demo),
  usb: new ChannelKeys(sodiumPrimitives, privateMessages.usb),
};
export const current = () => models[mode.value];
export const currentPrivate = () => privateMessages[mode.value];
export const currentChannelKeys = () => channelKeys[mode.value];
export const currentLocations = () => privateLocations[mode.value];
export const currentReactions = () => reactions[mode.value];
export const nodeCache = new NodeCache(placeStorage, () => recovery.writable);
placeStorage.onOpen(() => nodeCache.reload());
/** This browser's recorded track (map breadcrumbs). */
export const track = new TrackStore(placeStorage, () => recovery.writable);
placeStorage.onOpen(() => track.reload());

export const preferences: Preferences = readPreferences(localStorage);
export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]) {
  preferences[key] = value;
  try {
    writePreferences(localStorage, preferences);
  } catch {
    // Still applies for this session.
  }
  applyTheme();
  render();
}
export function applyTheme() {
  const day = preferences.theme === 'day';
  document.documentElement.dataset.theme = day ? 'day' : 'night';
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', day ? '#e9e9e6' : '#050505');
}

let lastConfig: { source: string; config: Config } | undefined;
/**
 * The device's settings, or the last ones it reported while the link is down, so channel names and
 * status stay readable. Anything that writes must use the live connection instead.
 */
export function knownConfig() {
  const { sync } = current().adapter.connection;
  if (sync.state === 'ready' && sync.config) {
    lastConfig = { source: mode.value, config: sync.config };
    return sync.config;
  }
  return lastConfig?.source === mode.value ? lastConfig.config : undefined;
}

export { writableConfig } from './settings-draft.ts';

export function setMessageStateError(message: string) {
  messageStateError = message;
}
/** Drops local message management when the app stops for a local wipe. */
export function disposeMessageState() {
  messageState = undefined;
}

let error = '';
export const currentError = () => error;
export function clearError() {
  error = '';
}
export function setError(message: string) {
  error = message;
}

let renderer = () => {};
/** main.ts installs the full render pass; UI modules call render() after changing state. */
export function setRenderer(fn: () => void) {
  renderer = fn;
}
export function render() {
  renderer();
}
export const showError = (value: unknown) => {
  error = value instanceof Error ? value.message : String(value);
  render();
};
