// Private messages on screen (D73): keeping the key swap going, the Private messages page, the
// notices above a direct conversation, and the two codes. The rules are in agent-core.
import type { SerialAdapter } from '../../packages/agent-core/serial.ts';
import {
  access,
  app,
  current,
  currentPrivate,
  demoPeople,
  knownConfig,
  mode,
  nodeCache,
  privateVault,
  recovery,
  render,
  showError,
} from './app-state.ts';
import { chooseConversation, lastDeviceId } from './messages-ui.ts';
import { rescan, setCodeHandler, showScanDone } from './channels-ui.ts';
import { canonicalNode, distinctLabel, plainName, shortNode } from './conversations.ts';
import { element, text } from './dom.ts';
import {
  isShowing,
  onPageChange,
  openedFromComms,
  openPage,
  openPageFromComms,
  openPageOver,
  setView,
} from './nav.ts';
import {
  CONTACT_PREFIX,
  formatContactCode,
  formatPrivateKeyCode,
  parseContactCode,
  parsePrivateKeyCode,
  PRIVATE_KEY_PREFIX,
} from './private-code.ts';
import {
  ACCEPT_KEY_BODY,
  changedText,
  COPY_WARNING,
  mismatchBody,
  REPLACE_KEY_BODY,
  SETUP_BODY,
  SETUP_TITLE,
  waitingText,
} from './private-words.ts';
import { isDirect } from './send-rules.ts';
import { confirmSheet, setNotice } from './ui.ts';
import { qrSvg } from './qr.ts';

/** The setup question was put off, so it isn't asked again until the app is opened again. */
let later = false;
let contactQr = '';
let keyQr = '';
const setupSheet = element<HTMLDialogElement>('private-setup');

export const personName = (node: string) =>
  distinctLabel(
    nodeCache.nodes.find(row => canonicalNode(row.node) === canonicalNode(node))?.name,
    node,
    nodeCache.nodes,
  );

const linkOf = (adapter: SerialAdapter) => {
  const { connection } = adapter;
  const offline =
    !!connection.capabilities?.radioVersion && connection.radioInfo?.reason !== 'ready';
  return {
    device: connection.device,
    canSend:
      connection.sync.state === 'ready' &&
      !offline &&
      !connection.messageBlockReason &&
      !connection.messaging.sendBlockReason,
    send: (payload: Uint8Array, destination: string, channel: number) =>
      adapter.sendMessagePayload(payload, destination, channel),
    received: connection.inbox.history,
    sent: connection.messaging.history,
    forgetReceived: (item: { device: string; origin: string; messageId: string }) =>
      connection.forgetReceived(item.device, item.origin, item.messageId),
    forgetSent: (id: string) => connection.forgetMessage(id),
  };
};

/** Runs before the messages are drawn, so key traffic is gone by the time they are read. */
export function tickPrivate() {
  const { adapter } = current();
  const device = adapter.connection.device;
  if (!device || !recovery.writable) return;
  const engine = currentPrivate();
  try {
    engine.tick(linkOf(adapter));
    if (mode.value === 'demo') {
      if (engine.identity(device) === 'unsettled') engine.settle(device);
      demoPeople.tick();
    }
    const kept = new Set(adapter.connection.messaging.history.map(row => row.id));
    engine.forgetSent(id => !kept.has(id));
  } catch (error) {
    showError(error);
  }
}

/** The setup question, once a radio is ready to use. */
function askSetup() {
  const { connection } = current().adapter;
  if (later || setupSheet.open || app.inert || document.querySelector('dialog[open]')) return;
  if (connection.sync.state !== 'ready' || connection.radioInfo?.reason !== 'ready') return;
  if (currentPrivate().identity(connection.device) !== 'unsettled') return;
  if (isShowing('private') || isShowing('channel-scan')) return;
  setupSheet.showModal();
}
function settle() {
  try {
    currentPrivate().settle(lastDeviceId()!);
  } catch (error) {
    showError(error);
  }
  render();
}

/** What stands in the way of private messages in this app, whoever they are for. */
function setupState(): 'damaged' | 'pin' | 'no-radio' | 'unsettled' | 'ready' {
  const engine = currentPrivate();
  const identity = engine.identity(lastDeviceId());
  if (engine.error) return 'damaged';
  if (identity === 'locked') return privateVault.needs === 'pin' ? 'pin' : 'damaged';
  return identity === 'missing' ? 'no-radio' : identity;
}

/** The notices and buttons above the message box of a direct conversation. */
export function renderThreadPrivate(destination: string) {
  const device = lastDeviceId();
  const engine = currentPrivate();
  const direct = isDirect(destination) && !!device;
  const contact = direct ? engine.contact(device, destination) : undefined;
  const name = personName(destination);
  const waiting =
    contact?.state === 'waiting' &&
    engine.waiting(device).some(row => row.to === canonicalNode(destination));
  const changed = contact?.state === 'changed';
  const setup = contact?.state === 'locked' || contact?.state === 'unsettled';
  setNotice(
    'thread-private',
    changed
      ? changedText(name)
      : waiting
        ? waitingText(name)
        : setup
          ? engine.identity(device) === 'unsettled'
            ? SETUP_TITLE
            : 'Private messages need your attention before you can write here.'
          : undefined,
    changed ? 'bad' : 'warn',
  );
  element('thread-private-setup').hidden = !setup || setupState() === 'no-radio';
  element('thread-private-scan').hidden = !changed && !waiting;
  text('thread-private-scan-label', `Scan ${name}'s code`);
  element('thread-private-ask').hidden = !waiting;
  element<HTMLButtonElement>('thread-private-ask').disabled = !contact?.canAsk;
  for (const id of ['thread-private-accept', 'thread-private-refuse'])
    element(id).hidden = !changed;
  element('conversation-verified').toggleAttribute('hidden', !contact?.verified || changed);
  element('conversation-verify').hidden = !contact || contact.state === 'self';
}

export function renderPrivate() {
  askSetup();
  if (isShowing('private-key')) renderKey();
  if (!isShowing('private')) return;
  const state = setupState();
  const device = lastDeviceId();
  element('private-no-radio').hidden = state !== 'no-radio';
  element('private-locked').hidden = state !== 'pin' && state !== 'damaged';
  element('private-unsettled').hidden = state !== 'unsettled';
  element('private-ready').hidden = state !== 'ready';
  element('private-unlock-form').hidden = state !== 'pin';
  element('private-pin-now-field').hidden = !access?.protected;
  element<HTMLInputElement>('private-pin-now').required = !!access?.protected;
  text(
    'private-locked-text',
    state === 'pin'
      ? 'Your private message keys are locked with a PIN you used before. An older version of this app changed the PIN without them. Enter the PIN you used before.'
      : 'Your private message keys could not be opened. They were kept, and nothing private is sent.',
  );
  element<HTMLButtonElement>('private-start-over').disabled = !recovery.writable;
  if (state !== 'ready') {
    contactQr = '';
    element('private-code').replaceChildren();
    return;
  }
  const code = currentPrivate().contactCode(device!);
  const label = plainName(knownConfig()?.label) || 'This radio';
  text('private-name', `${label} · ${shortNode(device!)}`);
  const value = formatContactCode(code);
  if (value === contactQr) return;
  contactQr = value;
  element('private-code').replaceChildren(qrSvg(value, `Contact code for ${label}`));
}

/** The private key's code. Only drawn on its own page, which only opens after the warning. */
function renderKey() {
  if (keyQr || setupState() !== 'ready') return;
  keyQr = formatPrivateKeyCode(currentPrivate().exportKey(lastDeviceId()!));
  element('private-key-code').replaceChildren(qrSvg(keyQr, 'Private message key'));
}
/** Takes the private key off the screen, for leaving its page or locking the app. */
export function closePrivateSecrets() {
  keyQr = contactQr = '';
  element('private-key-code').replaceChildren();
  element('private-code').replaceChildren();
  if (setupSheet.open) setupSheet.close();
  for (const id of ['private-pin-before', 'private-pin-now'])
    element<HTMLInputElement>(id).value = '';
  if (isShowing('private-key')) openPage('private');
}

async function contactScanned(value: string) {
  const code = parseContactCode(value);
  const device = lastDeviceId();
  if (!device) throw new Error('Connect your radio before checking a code.');
  const engine = currentPrivate();
  const name = personName(code.node);
  if (engine.verify(device, code) === 'mismatch') {
    const yes = await confirmSheet({
      title: `This isn't the key you have for ${name}`,
      body: mismatchBody(name),
      confirm: "Use the code's key",
      cancel: 'Keep the key I have',
      danger: true,
    });
    if (!yes) return rescan();
    engine.verify(device, code, true);
  }
  if (openedFromComms()) {
    chooseConversation(code.node, 0);
    setView('comms');
  } else showScanDone(`${name} is verified.`, 'private');
  render();
}

async function keyScanned(value: string) {
  const code = parsePrivateKeyCode(value);
  const device = lastDeviceId();
  if (!device) throw new Error('Connect your radio, then scan this again.');
  const engine = currentPrivate();
  if (canonicalNode(device) !== code.node)
    throw new Error('This key is for a different radio. Connect that radio, then scan it again.');
  const replace = engine.keyMatch(code) === 'different' && engine.identity(device) === 'ready';
  if (engine.keyMatch(code) !== 'same') {
    const yes = await confirmSheet({
      title: replace ? 'Replace the key for this radio?' : 'Use this key here?',
      body: replace
        ? REPLACE_KEY_BODY
        : 'This app will read and write private messages as you, the same as your other phone or browser. Only do this with a code from your own device.',
      confirm: replace ? 'Replace key' : 'Use key',
      danger: replace,
    });
    if (!yes) return rescan();
  }
  engine.importKey(device, code, replace);
  showScanDone('Your private message key is on this device now.', 'private');
  render();
}

/** Opens the scanner for a contact code, and comes back to where it was opened from. */
export function scanContact() {
  openPageFromComms('channel-scan');
  render();
}

export function initPrivate() {
  setCodeHandler(CONTACT_PREFIX, contactScanned);
  setCodeHandler(PRIVATE_KEY_PREFIX, keyScanned);
  text('private-setup-title', SETUP_TITLE);
  text('private-setup-body', SETUP_BODY);
  text('private-unsettled-title', SETUP_TITLE);
  text('private-unsettled-body', SETUP_BODY);
  text('private-key-warning', COPY_WARNING);
  onPageChange(left => {
    if (left !== 'private-key' && left !== 'private') return;
    keyQr = contactQr = '';
    element('private-key-code').replaceChildren();
    text('private-status', '');
    setNotice('private-error', undefined);
  });

  setupSheet.addEventListener('close', () => {
    const answer = setupSheet.returnValue;
    setupSheet.returnValue = '';
    if (answer === 'only') settle();
    else {
      later = true;
      if (answer === 'copy') openPage('private');
    }
    render();
  });
  element('private-only-here').addEventListener('click', settle);
  element('private-copy-here').addEventListener('click', () => {
    openPageOver('channel-scan');
    render();
  });

  const thread = () => element<HTMLInputElement>('message-destination').value;
  const settleChange = (action: () => void) => {
    try {
      action();
    } catch (error) {
      showError(error);
    }
    render();
  };
  element('thread-private-setup').addEventListener('click', () => openPage('private'));
  element('thread-private-scan').addEventListener('click', scanContact);
  element('thread-private-ask').addEventListener('click', () => {
    currentPrivate().askAgain(lastDeviceId()!, thread());
    render();
  });
  element('thread-private-accept').addEventListener('click', async () => {
    const node = thread(),
      name = personName(node);
    const yes = await confirmSheet({
      title: `Use ${name}'s new key?`,
      body: ACCEPT_KEY_BODY(name),
      confirm: 'Use new key',
      danger: true,
    });
    if (yes) settleChange(() => currentPrivate().acceptChange(lastDeviceId()!, node));
  });
  element('thread-private-refuse').addEventListener('click', () =>
    settleChange(() => currentPrivate().refuseChange(lastDeviceId()!, thread())),
  );

  element('private-scan').addEventListener('click', () => {
    openPageOver('channel-scan');
    render();
  });
  element('private-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(contactQr);
      text('private-status', 'Copied.');
    } catch {
      text('private-status', 'This browser blocked copying.');
    }
  });
  element('private-show-key').addEventListener('click', async () => {
    const yes = await confirmSheet({
      title: 'Show your private key?',
      body: COPY_WARNING,
      confirm: 'Show it',
      danger: true,
    });
    if (yes) openPage('private-key');
    render();
  });
  element('private-unlock-form').addEventListener('submit', event => {
    event.preventDefault();
    const before = element<HTMLInputElement>('private-pin-before'),
      now = element<HTMLInputElement>('private-pin-now');
    setNotice('private-error', undefined);
    try {
      if (!access?.recoverPrivate(before.value, now.value))
        throw new Error('That PIN does not open them.');
      currentPrivate().reload();
    } catch (error) {
      setNotice('private-error', error instanceof Error ? error.message : String(error), 'bad');
    }
    before.value = now.value = '';
    render();
  });
  element('private-start-over').addEventListener('click', async () => {
    const yes = await confirmSheet({
      title: 'Start over with a new key?',
      body: 'Private messages saved here can no longer be read, and any that are waiting to send are dropped. People you write to will see that your key changed.',
      confirm: 'Start over',
      danger: true,
    });
    if (!yes) return;
    try {
      privateVault.startOver();
      currentPrivate().reload();
    } catch (error) {
      setNotice('private-error', error instanceof Error ? error.message : String(error), 'bad');
    }
    render();
  });
}
