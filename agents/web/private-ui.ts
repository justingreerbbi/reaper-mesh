// Private messages on screen (D73): keeping the key swap going, the Private messages page, the
// notices above a direct conversation, and the two codes. The rules are in agent-core.
import type { ChannelReading } from '../../packages/agent-core/channel-keys.ts';
import type { ReceivedItem } from '../../packages/agent-core/private-messages.ts';
import { guideBeforePrivate } from './guide.ts';
import { pathNodes } from '../../packages/agent-core/route-path.ts';
import type { SerialAdapter } from '../../packages/agent-core/serial.ts';
import type { Content } from '../../packages/protocol/content.ts';
import { channelList } from '../../packages/protocol/radio-config.ts';
import {
  app,
  current,
  currentChannelKeys,
  currentLocations,
  currentPrivate,
  currentReactions,
  demoPeople,
  encryption,
  knownConfig,
  mode,
  nodeCache,
  preferences,
  privateVault,
  recovery,
  render,
  setPreference,
  showError,
} from './app-state.ts';
import { chooseConversation, lastDeviceId, messageTime } from './messages-ui.ts';
import { rescan, setCodeHandler, showScanDone } from './channels-ui.ts';
import {
  canonicalNode,
  distinctLabel,
  plainName,
  shortNode,
  type Outgoing,
} from './conversations.ts';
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
  newKeyText,
  COPY_WARNING,
  mismatchBody,
  REPLACE_KEY_BODY,
  SETUP_BODY,
  SETUP_TITLE,
  waitingText,
} from './private-words.ts';
import { openReceived } from './outgoing.ts';
import { readDevices } from './remembered-devices.ts';
import { knownRepeaters } from './repeater-ui.ts';
import { ROUTES_HELP, ROUTES_OLD_RADIO, ROUTES_TITLE } from './route-words.ts';
import { isDirect } from './send-rules.ts';
import { hmacSha256 } from './team.ts';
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

/**
 * The radios a sent private message went through (D86), or undefined when that isn't known. Tries every
 * radio this browser knows, its own ones included, since a relay on a roof is never discovered.
 */
export function routeNames(message: Outgoing) {
  const { pathKey, path } = message;
  if (!pathKey) return undefined;
  const own = [
    ...(mode.value === 'demo' ? [] : readDevices(localStorage)),
    ...knownRepeaters().map(row => ({ id: row.node, label: row.name })),
  ];
  const ends = [message.device, message.destination].map(canonicalNode);
  const known = [...nodeCache.nodes.map(row => row.node), ...own.map(row => row.id)].filter(
    node => !ends.includes(canonicalNode(node)),
  );
  return pathNodes(hmacSha256, { pathKey, path }, known).map(node => {
    if (!node || nodeCache.nodes.some(row => canonicalNode(row.node) === canonicalNode(node)))
      return node && personName(node);
    return distinctLabel(own.find(row => row.id === node)?.label, node, nodeCache.nodes);
  });
}
/** Turns routes on for the next messages, after saying what that shows to others. */
export async function offerRoutes() {
  const yes = await confirmSheet({ title: ROUTES_TITLE, body: ROUTES_HELP, confirm: 'Turn on' });
  if (yes) setPreference('showRoutes', true);
}

/** What this app may do with its connected radio, for private messages and positions. */
export const linkOf = (adapter: SerialAdapter) => {
  const { connection } = adapter;
  const offline =
    !!connection.capabilities?.radioVersion && connection.radioInfo?.reason !== 'ready';
  return {
    device: connection.device,
    canSend:
      connection.sync.state === 'ready' &&
      !offline &&
      connection.addressesReady &&
      !connection.messageBlockReason &&
      !connection.messaging.sendBlockReason,
    // Someone who may not have this radio's key can't recognize a packet that doesn't name them.
    send: (
      payload: Uint8Array,
      destination: string,
      channel: number,
      open?: boolean,
      written?: boolean,
    ) =>
      adapter.sendMessagePayload(
        payload,
        destination,
        channel,
        open ??
          (isDirect(destination) && currentPrivate().needsOpen(connection.device!, destination)),
        // Only what someone wrote. Receipts and reactions would tell a listener more for nothing.
        !!written && preferences.showRoutes,
      ),
    received: connection.inbox.history,
    sent: connection.messaging.history,
    forgetReceived: (item: { device: string; origin: string; messageId: string }) =>
      connection.forgetReceived(item.device, item.origin, item.messageId),
    forgetSent: (id: string) => connection.forgetMessage(id),
  };
};

/** What an encrypted channel message holds, whether it is words or key traffic. */
export function readChannel(item: ReceivedItem): ChannelReading | undefined {
  if (isDirect(item.destination) || !item.payloadHex) return undefined;
  const opened = openReceived(item);
  if (opened?.state === 'control') return opened;
  if (opened?.state === 'newer') return { content: { kind: 'unknown', writtenAt: 0 } };
  return opened?.state === 'decrypted' && opened.writtenAt !== undefined
    ? {
        content: { kind: 'text', text: opened.text, writtenAt: opened.writtenAt },
        signed: opened.signed,
      }
    : undefined;
}
/** Seals something for a private channel this radio is on, signed once its key is ready. */
export function sealForChannel(channel: number, content: string | Content) {
  const { device, sync } = current().adapter.connection;
  const channels = sync.config?.radio ? channelList(sync.config.radio) : [];
  return device &&
    encryption?.unlocked &&
    encryption.hasKey(channel) &&
    channels.some(row => row.id === channel)
    ? encryption.encrypt(content, channel, device, currentPrivate().signer(device))
    : undefined;
}

/** Runs before the messages are drawn, so key traffic is gone by the time they are read. */
export function tickPrivate() {
  const { adapter } = current();
  const device = adapter.connection.device;
  if (!device || !recovery.writable) return;
  const engine = currentPrivate();
  const { connection } = adapter;
  try {
    connection.setAddresses(
      encryption?.unlocked
        ? { channels: encryption.addressKeys(), people: engine.addressKeys(device) }
        : undefined,
    );
    engine.tick(linkOf(adapter));
    currentChannelKeys().tick({ ...linkOf(adapter), read: readChannel, seal: sealForChannel });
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
  // The walkthrough gets to private messages in its last step, so this waits until then.
  if (guideBeforePrivate()) return;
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
function setupState(): 'damaged' | 'no-radio' | 'unsettled' | 'ready' {
  const engine = currentPrivate();
  const identity = engine.identity(lastDeviceId());
  if (engine.error || identity === 'locked') return 'damaged';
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
  const changed = !!contact?.newKey,
    verified = !!contact?.verified;
  const setup = contact?.state === 'locked' || contact?.state === 'unsettled';
  setNotice(
    'thread-private',
    changed
      ? newKeyText(name, verified)
      : waiting
        ? waitingText(
            name,
            contact.askedAt === undefined ? undefined : messageTime(contact.askedAt),
            contact.asking,
          )
        : setup
          ? engine.identity(device) === 'unsettled'
            ? SETUP_TITLE
            : 'Private messages need your attention before you can write here.'
          : undefined,
    'warn',
  );
  element('thread-private-setup').hidden = !setup || setupState() === 'no-radio';
  element('thread-private-scan').hidden = !changed && !waiting;
  text('thread-private-scan-label', `Scan ${name}'s code`);
  element('thread-private-ask').hidden = !waiting;
  element<HTMLButtonElement>('thread-private-ask').disabled = !contact?.canAsk;
  element('thread-private-accept').hidden = !changed || verified;
  element('thread-private-refuse').hidden = !changed;
  element('conversation-verified').toggleAttribute('hidden', !verified);
  element('conversation-verify').hidden = !contact || contact.state === 'self';
}

export function renderPrivate() {
  askSetup();
  if (isShowing('private-key')) renderKey();
  if (!isShowing('private')) return;
  const state = setupState();
  const device = lastDeviceId();
  element('private-no-radio').hidden = state !== 'no-radio';
  element('private-locked').hidden = state !== 'damaged';
  element('private-unsettled').hidden = state !== 'unsettled';
  element('private-ready').hidden = state !== 'ready';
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
  const canTrace = current().adapter.connection.supportsRoutePaths;
  const routes = element<HTMLInputElement>('private-routes');
  routes.checked = preferences.showRoutes;
  // It can always be turned off.
  routes.disabled = !canTrace && !preferences.showRoutes;
  text('private-routes-help', canTrace ? ROUTES_HELP : `${ROUTES_OLD_RADIO} ${ROUTES_HELP}`);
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

  text('private-routes-title', ROUTES_TITLE);
  element('private-routes').addEventListener('change', event =>
    setPreference('showRoutes', (event.target as HTMLInputElement).checked),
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
      currentLocations().reload();
      currentReactions().reload();
    } catch (error) {
      setNotice('private-error', error instanceof Error ? error.message : String(error), 'bad');
    }
    render();
  });
}
