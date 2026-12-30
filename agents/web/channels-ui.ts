// Channels: the list, one channel's privacy and sharing, QR creation and scanning. Channels are
// identified by their on-air ID (D45); slots are only where the device stores them. Keys live in
// this browser; the codes are the same RMCH1 and RMKEY1 text the mobile app reads and writes.
import {
  DEFAULT_CHANNEL_IDS,
  DEFAULT_CHANNELS,
  channelList,
  formatChannelId,
  newChannelId,
  validRadio,
  withChannel,
  type RadioConfig,
} from '../../packages/protocol/radio-config.ts';
import { createKey, needsCode } from './channel-keys.ts';
import type { KeyMatch } from './encryption.ts';
import { parseChannelCode, planJoin, shareCodeFor, type ChannelCode } from './channel-codes.ts';
import {
  clearText,
  current,
  encryption,
  encryptionError,
  knownConfig,
  publicNotice,
  recovery,
  render,
  writableConfig,
} from './app-state.ts';
import { element, text } from './dom.ts';
import { chooseConversation, otherKeyNotice, publicStillEncrypted } from './messages-ui.ts';
import { clearTextBlock, looksEncrypted } from './outgoing.ts';
import { findCode } from './channel-invite.ts';
import {
  backPage,
  currentPage,
  isShowing,
  onPageChange,
  openedFromComms,
  openPage,
  openPageFromComms,
  setView,
} from './nav.ts';
import { saveConfig, UncertainSave, type SaveOutcome } from './config-save.ts';
import { bindMenu, confirmSheet, downloadBlob, icon, setNotice } from './ui.ts';
import { qrPixels, qrSvg, readQr } from './qr.ts';
import { TEAM_PREFIX } from './team.ts';

const CHANNEL_NAME = /^[A-Za-z0-9_-]{1,8}$/;
const CHANNEL_SLOTS = 8;
const SLOTS_FULL = 'All 8 channel slots are in use. Remove one to add another.';
const SCAN_INTERVAL_MS = 250;
const SCAN_WIDTH = 640;

/** What a code whose key isn't the one held here would do, said before it does it (D70). */
const REPLACE_NOTICES: Partial<Record<KeyMatch, string>> = {
  newer:
    "This code has a newer key than yours. If you replace it, your messages will use the code's key. Only do this if the code came from someone you trust. Messages you can already read stay readable.",
  different:
    "This code has a different key than yours. If you replace it, your messages will use the code's key, and people who only have your current key won't be able to read them. Only do this if the code came from someone you trust. Messages you can already read stay readable.",
  older:
    "This code has an older key than yours, so it may be out of date. Only replace your key if other people on this channel can't read your messages. Your messages will then use the code's key. Messages you can already read stay readable.",
};

const OUTCOME_ERRORS: Partial<Record<SaveOutcome, string>> = {
  conflict: 'The device changed first. Try again.',
  rejected: 'The device rejected this change.',
  unknown: "No confirmation arrived, so this may not have applied. It won't be resent.",
};

let selected: number | undefined;
let listSignature = '';
let qrCode = '';
let found: ChannelCode | undefined;
/** The person is being asked whether the found code's key may replace the one held here. */
let replacing = false;
let scanStream: MediaStream | undefined;
let scanTimer: ReturnType<typeof setInterval> | undefined;
/** A camera reports the same code many times a second, so only the first one counts. */
let lastRead: string | undefined;
let committing = false;

function table() {
  const radio = knownConfig()?.radio;
  return channelList({
    channels: radio?.channels ?? DEFAULT_CHANNELS,
    channelIds: radio?.channelIds ?? DEFAULT_CHANNEL_IDS,
  });
}
const selectedChannel = () => table().find(channel => channel.id === selected);
function blockedReason() {
  const { connection } = current().adapter;
  if (connection.sync.state !== 'ready') return 'Connect a device to change its channels.';
  return connection.radioBlockReason;
}
const showError = (id: string, error: unknown) =>
  setNotice(id, error instanceof Error ? error.message : String(error), 'bad');

/**
 * Channel changes go to the device straight away, since a code or key depends on them. Throws
 * UncertainSave when the device may have taken the change, and any other error when it did not.
 */
async function commit(next: (radio: RadioConfig) => RadioConfig) {
  const model = current();
  const { connection } = model.adapter;
  const config = connection.sync.config;
  if (!config?.radio || model.pending || connection.radioBlockReason)
    throw new Error(connection.radioBlockReason ?? 'Connect a device before saving.');
  const radio = next(config.radio);
  if (!validRadio(radio, config.region)) throw new Error('Those channel settings are not valid.');
  committing = true;
  render();
  try {
    const outcome = await saveConfig(model, { ...writableConfig(connection), radio });
    if (outcome === 'unknown') throw new UncertainSave(OUTCOME_ERRORS.unknown);
    if (outcome !== 'committed') throw new Error(OUTCOME_ERRORS[outcome]);
  } finally {
    committing = false;
    render();
  }
}

/** Why a channel can't be removed right now, for asking before trying. */
export const channelBlockReason = blockedReason;

/** Removes a channel from the device by its ID. Already gone counts, in case a confirmation was lost. */
export async function removeChannelFromDevice(id: number) {
  const channel = table().find(row => row.id === id);
  if (channel) await commit(radio => withChannel(radio, channel.slot, '', 0));
}

/** Why a channel name can't be used, or nothing while it is fine or still empty. */
function nameProblem(name: string, others: readonly { name: string }[]) {
  if (!name) return undefined;
  if (/\s/.test(name)) return "Names can't have spaces. Use - or _ instead.";
  if (!CHANNEL_NAME.test(name)) return 'Use up to 8 letters, digits, - or _.';
  if (others.some(channel => channel.name === name))
    return `You already have a channel named ${name}.`;
  return undefined;
}

/** Tells someone who had a key for Public that it is open now, before anything goes out on it. */
export async function askPublicOpen() {
  const yes = await confirmSheet({
    title: 'Public is open to everyone',
    body: 'You have a key for Public from an earlier version. Public is no longer encrypted, so anyone nearby can read what you send there. Messages you can already read stay readable, and direct messages still use that key. For a private group, make a new channel instead.',
    confirm: 'Got it',
  });
  if (yes) publicNotice.acknowledge();
  render();
}

/** Asks before sending without encryption where others encrypt, or may. The one way past the block. */
export async function askSendUnencrypted(destination: string, id: number) {
  if (clearTextBlock(destination, id) === 'public') return askPublicOpen();
  if (id === 0) {
    const yes = await confirmSheet({
      title: 'Send direct messages unencrypted?',
      body: "Someone here encrypts direct messages with an old Public key that this browser doesn't have. Anyone in range could read what you send, and that person may see it only as a hidden message. For a private conversation, make a new channel instead.",
      confirm: 'Send unencrypted',
      danger: true,
    });
    if (yes) clearText.allow(0);
    render();
    return;
  }
  const name = table().find(channel => channel.id === id)?.name ?? 'this channel';
  const yes = await confirmSheet({
    title: `Send unencrypted on ${name}?`,
    body:
      clearTextBlock(destination, id) === 'encrypted'
        ? 'Other people encrypt this channel. Anyone in range could read what you send, and the others may see it only as a hidden message. Scan their QR code instead if you can.'
        : "Anyone in range could read what you send. If the others here use a key, they may see your messages only as hidden ones, and you can't read theirs. Scan their QR code instead if you can.",
    confirm: 'Send unencrypted',
    danger: true,
  });
  if (yes) clearText.allow(id);
  render();
}

function vault() {
  if (!encryption) throw new Error(encryptionError || 'Encryption state unavailable.');
  return encryption;
}

/** Clears anything secret on screen, for leaving the page or locking the app. */
export function closeSecrets() {
  stopCamera();
  qrCode = '';
  element('share-qr').replaceChildren();
  text('share-status', '');
  found = undefined;
  lastRead = undefined;
  const join = element<HTMLDialogElement>('join-sheet');
  if (join.open) join.close();
  element<HTMLInputElement>('scan-paste').value = '';
  element<HTMLInputElement>('scan-image').value = '';
  setNotice('scan-error', undefined);
  element('scan-done').hidden = true;
  element('scan-content').hidden = false;
  if (currentPage() === 'channel-share' || currentPage() === 'channel-scan') {
    if (isShowing(currentPage())) backPage();
  }
}

/** The channel its page is about, for returning to it after a reload. */
export const openChannelId = () => selected;
export function openChannel(id: number) {
  selected = id;
  setNotice('channel-error', undefined);
  text('channel-remove-status', '');
  openPage('channel');
}

/** Why a channel can't be made or joined right now, for the + menu in Comms. */
function newChannelBlock() {
  const blocked = blockedReason();
  const full = table().length >= CHANNEL_SLOTS;
  return { create: blocked ?? (full ? SLOTS_FULL : undefined), join: blocked };
}

function renderNewMenu() {
  const { create, join } = newChannelBlock();
  element<HTMLButtonElement>('new-channel-create').disabled = !!create;
  element<HTMLButtonElement>('new-channel-join').disabled = !!join;
  text('new-channel-note', create ?? '');
  element('new-channel-note').hidden = !create;
}

/** The conversation for a channel, once a step that began in Comms is done. */
function openChannelConversation(id: number) {
  chooseConversation('broadcast', id);
  setView('comms');
  const title = element('conversation-title');
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
  render();
}

function renderList() {
  const channels = table();
  const free = channels.length < CHANNEL_SLOTS;
  // Opened from Comms, this page is only for making a channel.
  const creating = openedFromComms();
  text('channels-title', creating ? 'New channel' : 'Channels');
  text('channel-new-label', creating ? 'Name' : 'New channel');
  element('channels-status').hidden = creating;
  element('managed-channels').hidden = creating;
  element('channel-scan-open').hidden = creating;
  const blocked = blockedReason();
  text('channels-status', `${channels.length} of 8 in use`);
  text(
    'channel-new-help',
    free
      ? (nameProblem(element<HTMLInputElement>('channel-new-name').value, channels) ??
          'Up to 8 letters, digits, - or _.')
      : SLOTS_FULL,
  );
  setNotice('channels-blocked', blocked, 'warn');
  const privacy = channels.map(channel => {
    if (channel.id === 0) return { locked: false, detail: 'Open: anyone nearby can read this' };
    const required = !!encryption?.isRequired(channel.id);
    const hasKey = !!encryption?.hasKey(channel.id);
    if (required && hasKey) return { locked: true, detail: 'Encrypted' };
    if (looksEncrypted('broadcast', channel.id))
      return { locked: true, detail: 'Encrypted, no key' };
    if (!hasKey && clearText.encryptedByOthers(channel.id))
      return { locked: false, detail: 'Others encrypt this. You send unencrypted' };
    if (clearTextBlock('broadcast', channel.id))
      return { locked: false, detail: 'No key in this browser' };
    return { locked: false, detail: 'Not encrypted' };
  });
  const signature = JSON.stringify([channels, privacy]);
  if (signature !== listSignature) {
    listSignature = signature;
    element('managed-channels').replaceChildren(
      ...channels.map((channel, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'channel-row';
        const { locked, detail: words } = privacy[index];
        button.setAttribute('aria-label', `${channel.name}, ${words}`);
        const textBox = document.createElement('span');
        textBox.className = 'channel-text';
        const name = document.createElement('strong');
        name.textContent = channel.name;
        const detail = document.createElement('small');
        detail.textContent = words;
        textBox.append(name, detail);
        button.append(
          icon(locked ? 'lock' : 'lock-open', { className: locked ? 'is-locked' : 'is-open' }),
          textBox,
          icon('chevron-right', { className: 'row-chevron' }),
        );
        button.addEventListener('click', () => openChannel(channel.id));
        return button;
      }),
    );
  }
  const name = element<HTMLInputElement>('channel-new-name').value;
  const valid = CHANNEL_NAME.test(name) && !channels.some(channel => channel.name === name);
  const add = element<HTMLButtonElement>('channel-new-add');
  add.disabled = !valid || !free || !!blocked || committing || current().pending;
  element<HTMLButtonElement>('channel-scan-open').disabled = !!blocked;
}

function renderDetail() {
  const channel = selectedChannel();
  element('channel-gone').hidden = !!channel;
  element('channel-content').hidden = !channel;
  if (!channel) return;
  text('channel-title', channel.name);
  const isPublic = channel.id === 0;
  const required = !!encryption?.isRequired(channel.id);
  const hasKey = !!encryption?.hasKey(channel.id);
  const unlocked = !!encryption?.unlocked && recovery.writable;
  const block = clearTextBlock('broadcast', channel.id);
  const byOthers = !hasKey && (required || clearText.encryptedByOthers(channel.id));
  const unconfirmed = block === 'unconfirmed';
  const locked = looksEncrypted('broadcast', channel.id);
  element('channel-lock-on').hidden = !locked;
  element('channel-lock-off').hidden = locked;
  text(
    'channel-status',
    encryptionError ||
      (isPublic
        ? 'Open: anyone nearby can read this'
        : required && hasKey
          ? 'Encrypted'
          : required
            ? 'Encrypted, but this browser has no key'
            : hasKey
              ? "Not encrypted. The saved key isn't used"
              : byOthers
                ? 'Encrypted by others, but this browser has no key'
                : unconfirmed
                  ? 'No key in this browser'
                  : 'Not encrypted'),
  );
  element('channel-unkeyed').hidden = hasKey || isPublic;
  element('channel-about-public').hidden = !isPublic;
  element('channel-about-key').hidden = isPublic;
  element('channel-allow-clear').hidden = !block || required;
  setNotice('channel-other-key', otherKeyNotice('broadcast', channel.id), 'warn');
  element('channel-scan').hidden = isPublic;
  const createButton = element<HTMLButtonElement>('channel-create-key');
  createButton.disabled = !unlocked;
  // A key made here wouldn't match the one other people already use.
  const scan = !!encryption && needsCode(channel.id, encryption, clearText);
  createButton.hidden = scan;
  text(
    'channel-unkeyed-help',
    scan
      ? 'Other people encrypt this channel. Scan its QR code to get its key.'
      : unconfirmed
        ? 'If the others here use a key, scan its QR code. Sending is off until you do, or say that the channel isn’t encrypted. Create a key only if nobody has one yet.'
        : 'Without a key, anyone in range with a Reaper device can read this channel.',
  );

  const keyless = byOthers || unconfirmed;
  const code = !keyless && !isPublic;
  element('channel-share-open').hidden = !code;
  element('channel-share-none').hidden = code;
  text(
    'channel-share-none',
    isPublic
      ? "Every device already has Public, so there's nothing to share."
      : encryption?.unlocked
        ? 'Add its key here before sharing it.'
        : 'This channel is encrypted. Unlock the app to share it with its key.',
  );
  text('channel-share-label', hasKey ? 'Share channel and key' : 'Share channel');

  const blocked = blockedReason();
  text('channel-id', `Channel ID ${formatChannelId(channel.id)}`);
  element('channel-remove-card').hidden = isPublic;
  element<HTMLButtonElement>('channel-remove').disabled =
    !!blocked || committing || current().pending;
  const oldKey = isPublic && (hasKey || required);
  element('public-key-card').hidden = !oldKey;
  text(
    'public-key-help',
    required
      ? 'This browser has a key for Public from an earlier version. Your direct messages are encrypted with it, and it opens encrypted messages saved here.'
      : 'This browser has a key for Public from an earlier version. It opens encrypted messages saved here, and nothing is sent with it.',
  );
  element<HTMLButtonElement>('public-key-remove').disabled = !unlocked;
}

function renderShare() {
  const channel = selectedChannel();
  // Depends on the key, so a key that was replaced or removed can't leave an old code on screen.
  const missing =
    !!channel &&
    !encryption?.hasKey(channel.id) &&
    (encryption?.isRequired(channel.id) ||
      clearText.encryptedByOthers(channel.id) ||
      !!clearTextBlock('broadcast', channel.id));
  const code = channel && encryption && !missing ? shareCodeFor(channel, encryption) : null;
  element('share-none').hidden = !!code;
  element('share-content').hidden = !code;
  text(
    'share-none',
    missing
      ? encryption?.unlocked
        ? "This channel is encrypted and its key isn't in this browser, so it can't be shared from here."
        : 'This channel is encrypted. Unlock the app to share it.'
      : "There's nothing to share for this channel.",
  );
  if (!code) {
    qrCode = '';
    element('share-qr').replaceChildren();
  }
  element('share-open').hidden = !openedFromComms();
  if (!channel || !code) return;
  const hasKey = !!encryption?.hasKey(channel.id);
  text('share-title', `Share ${channel.name}`);
  text('share-heading', hasKey ? 'Scan to join, with the key' : 'Scan to join');
  setNotice(
    'share-warning',
    hasKey
      ? 'This code contains the channel key. Anyone who gets it, including from a photo or a shared image, can read this channel.'
      : "This channel isn't encrypted, so anyone with this code can join and read it.",
    hasKey ? 'warn' : 'good',
  );
  text('share-copy-label', hasKey ? 'Copy key as text' : 'Copy as text');
  if (code === qrCode) return;
  qrCode = code;
  element('share-qr').replaceChildren(qrSvg(code, `QR code for ${channel.name}`));
}

function renderScan() {
  element<HTMLButtonElement>('scan-use').disabled =
    !element<HTMLInputElement>('scan-paste').value.trim();
}

export function renderChannels() {
  if (!element('new-channel-menu').hidden) renderNewMenu();
  if (isShowing('channels')) renderList();
  if (isShowing('channel')) renderDetail();
  if (isShowing('channel-share')) renderShare();
  if (isShowing('channel-scan')) renderScan();
}

async function qrBlob() {
  const { data, width } = qrPixels(qrCode, 12);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = width;
  canvas
    .getContext('2d')!
    .putImageData(new ImageData(new Uint8ClampedArray(data), width, width), 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not draw the code.')))),
  );
}
const qrFileName = () => `reaper-channel-${selectedChannel()?.name ?? 'code'}.png`;

function stopCamera() {
  clearInterval(scanTimer);
  scanTimer = undefined;
  for (const track of scanStream?.getTracks() ?? []) track.stop();
  scanStream = undefined;
  const video = element<HTMLVideoElement>('scan-video');
  video.srcObject = null;
  video.hidden = true;
  element('scan-idle').hidden = false;
}

let teamCodeHandler: ((value: string) => Promise<void>) | undefined;
/** Team codes are scanned here too, and handled by the radio network page. */
export function setTeamCodeHandler(handler: (value: string) => Promise<void>) {
  teamCodeHandler = handler;
}

function readCode(value: string | undefined) {
  if (!value || value === lastRead || found) return;
  lastRead = value;
  if (findCode(value).startsWith(TEAM_PREFIX) && teamCodeHandler) {
    stopCamera();
    setNotice('scan-error', undefined);
    teamCodeHandler(value).catch(error => showError('scan-error', error));
    return;
  }
  try {
    const code = parseChannelCode(value);
    setNotice('scan-error', undefined);
    askJoin(code);
  } catch (error) {
    showError('scan-error', error);
  }
}

function askJoin(code: ChannelCode) {
  // Said before asking, so nobody agrees to something that can't happen.
  planJoin(code, table());
  found = code;
  stopCamera();
  const onDevice = table().find(channel => channel.id === code.id);
  const replaceNotice = code.key
    ? REPLACE_NOTICES[encryption?.keyMatch(code.key, code.id) ?? 'none']
    : undefined;
  replacing = !!replaceNotice;
  const haveKey = !code.key && !!encryption?.hasKey(code.id);
  text(
    'join-title',
    replacing
      ? `Replace the key for ${onDevice?.name ?? code.name ?? 'this channel'}?`
      : code.keyOnly
        ? 'Add this channel key?'
        : `Join ${code.name}?`,
  );
  setNotice(
    'join-notice',
    replaceNotice ??
      (code.key
        ? 'Encrypted. The key will be saved in this browser.'
        : haveKey
          ? 'Encrypted. This code has no key in it, but this browser already has one for this channel.'
          : 'Not encrypted. Anyone in range with a Reaper device can read this channel.'),
    (code.key && !replacing) || haveKey ? 'good' : 'warn',
  );
  text(
    'join-detail',
    code.keyOnly || (replacing && onDevice)
      ? ''
      : 'Your device stops any messages waiting to send when its channels change.',
  );
  text('join-confirm', replacing ? 'Replace key' : code.keyOnly ? 'Add key' : 'Join');
  element<HTMLButtonElement>('join-confirm').disabled = false;
  element<HTMLDialogElement>('join-sheet').showModal();
}

async function confirmJoin() {
  const code = found!;
  const quick = openedFromComms();
  const button = element<HTMLButtonElement>('join-confirm');
  button.disabled = true;
  try {
    const plan = planJoin(code, table());
    // Keys live in this browser only, so importing first cannot leave the device half-joined.
    if (code.key) {
      vault().importBundle(code.key, code.id, replacing);
      clearText.clear(code.id);
    }
    if (!plan.existing) await commit(radio => withChannel(radio, plan.slot, code.name!, code.id));
    // The person was told that this code has no key, so the channel is known to be open.
    if (!code.key && clearText.unconfirmed(code.id, !!encryption?.hasKey(code.id)))
      clearText.allow(code.id);
    const name = plan.existing?.name ?? code.name;
    element<HTMLDialogElement>('join-sheet').close();
    found = undefined;
    if (quick && openedFromComms() && isShowing('channel-scan')) {
      openChannelConversation(code.id);
      return;
    }
    text(
      'scan-done-text',
      plan.existing && code.key
        ? `Key ${replacing ? 'replaced for' : 'added to'} ${name}.`
        : plan.existing
          ? `Already joined ${name}.`
          : `Joined ${name}${code.key ? ', encrypted' : ''}.`,
    );
    element('scan-content').hidden = true;
    element('scan-done').hidden = false;
    element<HTMLInputElement>('scan-paste').value = '';
  } catch (error) {
    element<HTMLDialogElement>('join-sheet').close();
    found = undefined;
    lastRead = undefined;
    showError('scan-error', error);
  }
  render();
}

function scanFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  if (video.readyState < 2 || !video.videoWidth) return;
  const scale = Math.min(1, SCAN_WIDTH / video.videoWidth);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  readCode(readQr(data, canvas.width, canvas.height));
}

async function startCamera() {
  setNotice('scan-error', undefined);
  try {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error('This browser has no camera access. Choose an image or paste a code.');
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    if (currentPage() !== 'channel-scan') return stopCamera();
    const video = element<HTMLVideoElement>('scan-video');
    video.srcObject = scanStream;
    video.hidden = false;
    element('scan-idle').hidden = true;
    await video.play();
    const canvas = document.createElement('canvas');
    scanTimer = setInterval(() => scanFrame(video, canvas), SCAN_INTERVAL_MS);
  } catch (error) {
    stopCamera();
    showError(
      'scan-error',
      error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Camera access is off. Allow it in your browser, or choose an image or paste a code.'
        : error,
    );
  }
}

async function readImage(file: File) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const value = readQr(data, canvas.width, canvas.height);
    if (!value) throw new Error('No QR code found in that image.');
    lastRead = undefined;
    readCode(value);
  } catch (error) {
    showError('scan-error', error);
  }
}

/** The page with a channel's QR code. */
function openShare(id: number, open = openPage) {
  selected = id;
  qrCode = '';
  text('share-status', '');
  element('share-native').hidden = !navigator.canShare?.({
    files: [new File([new Uint8Array(1)], 'code.png', { type: 'image/png' })],
  });
  open('channel-share');
}

export function initChannels() {
  const closeMenu = bindMenu(
    element<HTMLButtonElement>('new-channel'),
    element('new-channel-menu'),
    renderNewMenu,
  );
  element('new-channel-create').addEventListener('click', () => {
    closeMenu();
    setNotice('channels-error', undefined);
    // Whatever was chosen for the last one, a new channel starts out encrypted.
    element<HTMLInputElement>('channel-new-encrypt').checked = true;
    openPageFromComms('channels');
    render();
    element('channel-new-name').focus();
  });
  element('new-channel-join').addEventListener('click', () => {
    closeMenu();
    openPageFromComms('channel-scan');
    render();
  });
  element('share-open').addEventListener('click', () => openChannelConversation(selected!));
  onPageChange((left, entered) => {
    const secret = left === 'channel-share' || left === 'channel-scan';
    if (!secret) return;
    stopCamera();
    qrCode = '';
    element('share-qr').replaceChildren();
    text('share-status', '');
    element<HTMLInputElement>('scan-paste').value = '';
    if (entered !== left) {
      element('scan-done').hidden = true;
      element('scan-content').hidden = false;
      lastRead = undefined;
      setNotice('scan-error', undefined);
    }
  });

  element('channel-new-name').addEventListener('input', () => render());
  element('channel-new-form').addEventListener('submit', async event => {
    event.preventDefault();
    const input = element<HTMLInputElement>('channel-new-name');
    if (element<HTMLButtonElement>('channel-new-add').disabled) return;
    const quick = openedFromComms();
    setNotice('channels-error', undefined);
    try {
      const name = input.value;
      const channels = table();
      const id = newChannelId(channels.map(channel => channel.id));
      const plan = planJoin({ id, name, keyOnly: false }, channels);
      const encrypt = element<HTMLInputElement>('channel-new-encrypt').checked;
      // The key comes first, so a channel can never reach the device without the one it needs.
      if (encrypt) vault().generate(id);
      try {
        await commit(radio => withChannel(radio, plan.slot, name, id));
      } catch (error) {
        // Kept when the device may have the channel, which then shows up encrypted.
        if (encrypt && !(error instanceof UncertainSave)) vault().reset(id);
        if (!encrypt && error instanceof UncertainSave) clearText.allow(id);
        if (encrypt && error instanceof UncertainSave)
          throw new Error(
            `${error.message} If ${name} is on the device when it reconnects, its key is already in this browser.`,
          );
        throw error;
      }
      if (!encrypt) clearText.allow(id);
      input.value = '';
      if (quick && openedFromComms() && isShowing('channels')) {
        // Chosen first, so Back from the code goes to the conversation as well.
        chooseConversation('broadcast', id);
        openShare(id, openPageFromComms);
      }
    } catch (error) {
      showError('channels-error', error);
    }
    render();
  });
  element('channel-scan-open').addEventListener('click', () => openPage('channel-scan'));

  element('channel-scan').addEventListener('click', () => openPage('channel-scan'));
  element('channel-create-key').addEventListener('click', () => {
    setNotice('channel-error', undefined);
    try {
      createKey(selected!, vault(), clearText);
    } catch (error) {
      showError('channel-error', error);
    }
    render();
  });
  element('channel-allow-clear').addEventListener(
    'click',
    () => void askSendUnencrypted('broadcast', selected!),
  );
  element('channel-share-open').addEventListener('click', () => openShare(selected!));
  // Direct messages still use the old key, so this is the way out for someone whose contacts lack it.
  element('public-key-remove').addEventListener('click', async () => {
    setNotice('channel-error', undefined);
    const yes = await confirmSheet({
      title: 'Remove the old Public key?',
      body: 'Your direct messages go out unencrypted from then on, so anyone in range can read them. Public is open either way. Messages stay, but ones encrypted with this key can no longer be read here.',
      confirm: 'Remove key',
      danger: true,
    });
    if (!yes) return;
    try {
      vault().reset(0);
      clearText.clear(0);
      // Messages stay, and encrypted ones among them would turn sending off again.
      // Marked first, since only a channel known to be encrypted can be allowed past that.
      if (publicStillEncrypted()) {
        clearText.sawEncrypted(0);
        clearText.allow(0);
      }
      text('channel-remove-status', 'Old key removed.');
    } catch (error) {
      showError('channel-error', error);
    }
    render();
  });
  element('channel-remove').addEventListener('click', async () => {
    setNotice('channel-error', undefined);
    const channel = selectedChannel();
    if (!channel || channel.slot === 0) return;
    try {
      const yes = await confirmSheet({
        title: `Remove ${channel.name}?`,
        body: 'This device stops sending and receiving on it, and messages waiting to send are cancelled. Its chat history and key stay in this browser, so you can rejoin later with its QR code.',
        confirm: 'Remove',
        danger: true,
      });
      if (!yes) return;
      await commit(radio => withChannel(radio, channel.slot, '', 0));
      openPage('channels');
    } catch (error) {
      showError('channel-error', error);
    }
    render();
  });

  element('share-download').addEventListener('click', async () => {
    try {
      downloadBlob(qrFileName(), await qrBlob());
    } catch (error) {
      text('share-status', error instanceof Error ? error.message : String(error));
    }
  });
  element('share-native').addEventListener('click', async () => {
    try {
      const file = new File([await qrBlob()], qrFileName(), { type: 'image/png' });
      await navigator.share({ files: [file] });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        text('share-status', error instanceof Error ? error.message : String(error));
    }
  });
  element('share-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(qrCode);
      text('share-status', 'Copied.');
    } catch {
      text('share-status', 'This browser blocked copying.');
    }
  });

  element('scan-start').addEventListener('click', () => void startCamera());
  element('scan-image').addEventListener('change', () => {
    const input = element<HTMLInputElement>('scan-image');
    const file = input.files?.[0];
    if (file) void readImage(file);
    input.value = '';
  });
  element('scan-paste').addEventListener('input', () => render());
  element('scan-paste-form').addEventListener('submit', event => {
    event.preventDefault();
    lastRead = undefined;
    readCode(element<HTMLInputElement>('scan-paste').value);
  });
  element('scan-done-close').addEventListener('click', () => openPage('channels'));
  element('join-confirm').addEventListener('click', () => void confirmJoin());
  const cancelJoin = () => {
    found = undefined;
    lastRead = undefined;
    const sheet = element<HTMLDialogElement>('join-sheet');
    if (sheet.open) sheet.close();
  };
  element('join-cancel').addEventListener('click', cancelJoin);
  element('join-sheet').addEventListener('cancel', event => {
    event.preventDefault();
    cancelJoin();
  });
}
