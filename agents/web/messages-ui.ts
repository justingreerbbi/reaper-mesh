// Conversations, the message thread, drafts, local deletion and unread state.
import { REPEATER_BLOCK, REPEATER_RECIPIENT } from './repeater.ts';
import { isRepeater } from './repeater-ui.ts';
import { MAP_PREFIX } from '../../packages/protocol/map-item.ts';
import {
  DEFAULT_CHANNEL_IDS,
  DEFAULT_CHANNELS,
  channelList as deviceChannels,
} from '../../packages/protocol/radio-config.ts';
import {
  isSignedPublic,
  MAX_CHANNEL_TEXT_BYTES,
  MAX_SIGNED_TEXT_BYTES,
} from '../../packages/protocol/channel-message.ts';
import { readPublicMessage, type Signed } from '../../packages/agent-core/channel-messages.ts';
import { writtenNote } from '../../packages/protocol/content.ts';
import {
  isOpenReaction,
  NO_REACTION,
  reactionOf,
  REACTIONS,
} from '../../packages/protocol/reaction.ts';
import type { ShownReactions } from '../../packages/agent-core/reactions.ts';
import {
  isPrivateControl,
  isOpenDirect,
  isPrivateMessage,
  MAX_PRIVATE_TEXT_BYTES,
} from '../../packages/protocol/private-message.ts';
import type { SerialAdapter } from '../../packages/agent-core/serial.ts';
import {
  channelIdentities,
  hexBytes,
  receivedKey,
  sentKey,
  messageScope,
  inConversation,
} from './message-state.ts';
import {
  canDeleteConversation,
  conversations,
  threadMessages,
  conversationKey,
  canonicalNode,
  distinctLabel,
  plainName,
  shortNode,
  ConversationDrafts,
  channelLabel,
  deliveryOf,
  otherKeySenders,
  privacyText,
  type Conversation,
  type Order,
  type Incoming,
  type Outgoing,
} from './conversations.ts';
import {
  app,
  clearError,
  current,
  currentError,
  currentPrivate,
  currentReactions,
  disposeMessageState,
  encryption,
  encryptionError,
  keyTimes,
  knownConfig,
  messageState,
  messageStateError,
  mode,
  models,
  nodeCache,
  preferences,
  privateLocations,
  reactions,
  recovery,
  render,
  setMessageStateError,
  showError,
} from './app-state.ts';
import { element, text } from './dom.ts';
import { accessDialog, onLocalAppStop } from './access-ui.ts';
import { channelBlockReason, openChannel, removeChannelFromDevice } from './channels-ui.ts';
import { teamOnAir } from './network-ui.ts';
import { mapWorkspace, selectNode, setSelectedNode } from './map-ui.ts';
import { currentView, openPage, setView } from './nav.ts';
import type { OpenConversation } from './place.ts';
import {
  canSendAgain,
  channelSendBlock,
  encrypts,
  isDirect,
  looksEncrypted,
  needsKey,
  openReceived,
  sendOver,
  signsPublic,
} from './outgoing.ts';
import { PRIVATE_NOTES, privateText } from './private-words.ts';
import {
  offerRoutes,
  personName,
  renderThreadPrivate,
  routeNames,
  scanContact,
} from './private-ui.ts';
import { ROUTE_UNKNOWN, routeLine } from './route-words.ts';
import { isPublic } from './public-open.ts';
import { canReact, receivedTarget } from './reaction-share.ts';
import {
  notFromText,
  SIGNATURE_HELP,
  SIGNATURE_LABELS,
  SIGNED_NOT_BRIDGED,
} from './signature-words.ts';
import {
  OTHER_NETWORKS_REMINDER,
  otherMessage,
  otherNetworksLimit,
  usesOtherNetworks,
} from './other-networks.ts';
import { bindMenu, confirmSheet, icon, setNotice } from './ui.ts';
import { alertFor, Announcer, away, show as showAlerts, type Alert } from './notifications.ts';

const deleteDialog = element<HTMLDialogElement>('delete-history');
const linkLost = () => !!document.querySelector('#link-banner:not([hidden])');
/** Grows the message box with what's typed, up to the limit in the stylesheet. */
function autosizeComposer() {
  const box = element<HTMLTextAreaElement>('message-body');
  box.addEventListener('input', () => {
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  });
}
let deletePlan:
  | {
      source: string;
      device: string;
      connection: SerialAdapter['connection'];
      keys: string[];
      outgoing: string[];
      waiting: string[];
      conversation?: { scope: string; key: string };
      clearDraft?: string;
    }
  | undefined;
let messageSignature = '';
const recentConversations = new Map<string, { destination: string; channel: number }>();
const drafts = new ConversationDrafts();
let draftKey = '';
let lastDevice: string | undefined =
  recovery.connection.messaging.history.at(-1)?.device ??
  recovery.connection.inbox.history.at(-1)?.device;
let lastScope = '';
/** The conversation from before a reload, until its device is back or another is chosen. */
let returning: OpenConversation | undefined;
let conversationFilter: 'all' | 'channel' | 'direct' = 'all';
let conversationRows: Conversation[] = [];
/** Sent messages with their delivery details open. */
const openDelivery = new Set<string>();
let armedPhrase: string | undefined;
/** The next redraw goes to the newest message, because the person just sent it. */
let scrollToNewest = false;
/** What the device answered when asked about a message it no longer knows. */
const checkResults = new Map<string, string>();
let armTimer: ReturnType<typeof setTimeout> | undefined;
let connectAction = () => {};
/** The last failed send. It belongs to its conversation, so it goes when another is opened. */
let sendError = '';

/** Brevity phrases for gloved hands. Tapping arms one; a second tap sends it. */
const QUICK_PHRASES = ['Need help', 'Received', 'Moving', 'Holding', 'At rally', 'All clear'];
const ARM_MS = 3000;

/** The message whose choice of reactions is open. */
let choosingFor = '';

/** Hidden unencrypted messages the person asked to see. */
const shownRejected = new Set<string>();

/** Why an encrypted message can't be shown. Its text is never displayed unless it authenticated. */
const CRYPTO_NOTES: Record<string, string> = {
  'key-needed': "Encrypted message. This browser doesn't have the key.",
  invalid: 'Encrypted message that failed its security check. Not shown.',
  replay: 'Duplicate of an earlier encrypted message. Not shown.',
  unsupported: "In a format this app doesn't support. Not shown.",
  'plaintext-rejected':
    'Sent without encryption, so it could be from anyone. Hidden because this channel is encrypted.',
  locked: 'Encrypted message. Unlock the app to read it.',
  newer: 'From a newer version of Reaper Mesh. Update this app to see it.',
};
/** What a message not on show is called, in the list and in notifications. */
const UNREADABLE_TEXT = 'Private message';
const UNENCRYPTED_TEXT = 'Unencrypted message, hidden';
const OPEN_REJECTED = 'private-open-rejected';
export function setConnectAction(action: () => void) {
  connectAction = action;
}
export const lastDeviceId = () => lastDevice;
/** What this person has sent on the device, as last drawn. */
export let sentMessages: readonly Outgoing[] = [];
/** Opens this conversation once its device is known, which can take until it connects. */
export function returnToConversation(conversation: OpenConversation | undefined) {
  returning = conversation;
}
/** The conversation to come back to after a reload. */
export function openConversation(): OpenConversation | undefined {
  if (returning || !lastDevice || !lastScope) return returning;
  return {
    scope: lastScope,
    destination: element<HTMLInputElement>('message-destination').value,
    channel: Number(element<HTMLSelectElement>('message-channel').value),
    open: app.classList.contains('has-conversation'),
  };
}
/** Quick phrases need two taps in one conversation, so changing it starts over. */
function disarmPhrase() {
  clearTimeout(armTimer);
  armedPhrase = undefined;
}
/** The order this browser first saw messages in, which a reload keeps. */
const seenOrder: Order = m =>
  // What hasn't been sent yet comes last.
  m.entry?.state === 'waiting'
    ? Infinity
    : messageState?.rank(
        m.received
          ? receivedKey(mode.value, m.received)
          : sentKey(mode.value, m.entry.device, m.entry.id),
      );
/** The conversations on show, for choosing where to share something. */
export const shareTargets = () => conversationRows;
export { shortNode } from './conversations.ts';

/** Forces the thread to re-render on the next pass. */
export function invalidateThread() {
  messageSignature = '';
}
export function messagesModeChanged() {
  if (draftKey) drafts.save(draftKey, element<HTMLTextAreaElement>('message-body').value);
  lastDevice =
    current().adapter.connection.device ??
    current().adapter.connection.messaging.history.at(-1)?.device ??
    current().adapter.connection.inbox.history.at(-1)?.device;
  lastScope = '';
}

function requestDelete(
  keys: string[],
  outgoing: string[],
  waiting: string[],
  description: string,
  conversation?: { scope: string; key: string },
) {
  const connection = current().adapter.connection;
  if (!messageState || !recovery.writable || !lastDevice) return;
  if (
    outgoing.some(id => connection.messaging.history.find(m => m.id === id)?.state === 'receiving')
  ) {
    showError('Wait for the current upload before deleting.');
    return;
  }
  deletePlan = {
    source: mode.value,
    device: lastDevice,
    connection,
    keys,
    outgoing,
    waiting,
    conversation,
    ...(conversation ? { clearDraft: `${mode.value}:${lastDevice}:${conversation.key}` } : {}),
  };
  text('delete-description', description);
  deleteDialog.showModal();
}

const DELIVERY_ICONS = {
  pending: 'circle-dashed',
  sent: 'circle-check',
  unconfirmed: 'check',
  done: 'check-check',
  failed: 'circle-alert',
  unknown: 'circle-help',
};
function deliveryIcon(m: Outgoing) {
  const delivery = deliveryOf(m, personName(m.destination));
  const svg = icon(DELIVERY_ICONS[delivery.icon], {
    label: delivery.label,
    className: 'delivery-icon',
  });
  svg.dataset.tone = delivery.tone;
  return svg;
}
export function messageTime(at: number) {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

/** Local identities of a thread's retained messages on the current device. */
function threadIdentities(destination: string, channel: number) {
  const connection = current().adapter.connection;
  const messages = threadMessages(
    lastDevice,
    destination,
    channel,
    connection.messaging.history,
    connection.inbox.history,
  );
  const keys = messages.map(m =>
    m.received
      ? receivedKey(mode.value, m.received)
      : sentKey(mode.value, lastDevice!, m.entry!.id),
  );
  return {
    messages,
    keys,
    outgoing: messages.flatMap(m => (m.entry ? [m.entry.id] : [])),
    waiting: waitingEntries(destination, channel).map(entry => entry.id),
  };
}
/** Private messages still in this app, shown as sent ones that haven't gone. */
function waitingEntries(destination?: string, channel?: number): Outgoing[] {
  const engine = currentPrivate();
  return engine
    .waiting(lastDevice)
    .filter(
      row =>
        destination === undefined ||
        (row.to === canonicalNode(destination) && row.channel === channel),
    )
    .map(row => ({
      id: row.id,
      device: lastDevice!,
      destination: row.destination,
      channel: row.channel,
      text: row.text.startsWith(MAP_PREFIX) ? 'Shared map item' : row.text,
      mapWire: row.text.startsWith(MAP_PREFIX) ? row.text : undefined,
      state: 'waiting',
      isPrivate: true,
      waiting: row.held
        ? 'held'
        : engine.contact(lastDevice, row.destination).state === 'waiting'
          ? 'key'
          : 'turn',
      at: row.at,
    }));
}

/** A direct message that isn't private is never shown, since anyone could have written it (D73). */
const openDirect = <T extends Incoming | Outgoing>(m: T): T => ({
  ...m,
  mapWire: undefined,
  text: UNENCRYPTED_TEXT,
  encryptionState: OPEN_REJECTED,
});

/** A sent message as it reads here. Nobody can open their own private message, so its words are kept. */
function readSent<T extends Outgoing>(m: T, device: string): T {
  const shown = (body: string, fields: Partial<Outgoing> = {}) => ({
    ...m,
    ...fields,
    mapWire: body.startsWith(MAP_PREFIX) ? body : undefined,
    text: body.startsWith(MAP_PREFIX) ? 'Shared map item' : body,
  });
  if (isOpenReaction(m.payloadHex)) return { ...m, encryptionState: 'control' };
  if (isPrivateMessage(m.payloadHex)) {
    const sent = currentPrivate().sentText(m.id);
    return sent
      ? shown(sent.text, { isPrivate: true, encryptionState: 'decrypted', result: sent.result })
      : { ...m, text: UNREADABLE_TEXT, isPrivate: true, encryptionState: 'not-kept' };
  }
  if (isOpenDirect(m.device, m.destination, m.payloadHex)) return openDirect(m);
  if (!m.payloadHex) return shown(m.text);
  if (isSignedPublic(m.payloadHex)) {
    const read = readPublicMessage(hexBytes(m.payloadHex), device)?.content;
    return read?.kind === 'text'
      ? shown(read.text)
      : { ...m, encryptionState: read?.kind === 'reaction' ? 'control' : 'unsupported' };
  }
  const result = encryption?.decrypt(hexBytes(m.payloadHex), m.channel, device, m.destination);
  return result?.state === 'decrypted'
    ? shown(result.text, { encryptionState: result.state })
    : {
        ...m,
        mapWire: undefined,
        text: 'Encrypted message',
        encryptionState: result?.state ?? 'locked',
      };
}

/** One on Public, which shows without any key. */
const isPublicReaction = (m: Incoming) =>
  isPublic(m.destination, m.channel) &&
  (isOpenReaction(m.payloadHex) ||
    (isSignedPublic(m.payloadHex) &&
      readPublicMessage(hexBytes(m.payloadHex!), m.origin)?.content.kind === 'reaction'));

/** A received message as it reads here, or why it doesn't. */
function readReceived<T extends Incoming>(m: T): T {
  const key = receivedKey(mode.value, m);
  const shown = (body: string, fields: Partial<Incoming> = {}) => ({
    ...m,
    ...fields,
    mapWire: body.startsWith(MAP_PREFIX) ? body : undefined,
    text: body.startsWith(MAP_PREFIX) ? 'Shared map item' : body,
  });
  if (isOpenDirect(m.origin, m.destination, m.payloadHex)) return openDirect(m);
  if (isDirect(m.destination) && isPrivateMessage(m.payloadHex)) {
    const { state, text: body, writtenAt } = currentPrivate().open(m);
    if (state === 'control') return { ...m, encryptionState: state };
    return state === 'decrypted'
      ? shown(body, { isPrivate: true, encryptionState: state, writtenAt })
      : { ...m, text: UNREADABLE_TEXT, encryptionState: `private-${state}` };
  }
  const signedBy = (signed: Signed | undefined) =>
    currentPrivate().signature(m.device, m.origin, signed);
  if (isPublic(m.destination, m.channel) && isSignedPublic(m.payloadHex)) {
    const read = readPublicMessage(hexBytes(m.payloadHex!), m.origin);
    if (read?.content.kind === 'reaction') return { ...m, encryptionState: 'control' };
    if (!read || read.content.kind !== 'text')
      return { ...m, encryptionState: read ? 'newer' : 'unsupported' };
    const { text: body, writtenAt } = read.content;
    return shown(body, { signature: signedBy(read.signed), writtenAt });
  }
  const result = m.payloadHex ? openReceived(m) : undefined;
  if (m.payloadHex && result?.state !== 'decrypted')
    return {
      ...m,
      mapWire: undefined,
      text: 'Encrypted message',
      encryptionState: result?.state ?? 'locked',
    };
  const body = result?.text ?? m.text;
  const seen = messageState?.rank(key) !== undefined,
    at = messageState?.time(key);
  if (
    !m.payloadHex &&
    !isDirect(m.destination) &&
    encrypts('broadcast', m.channel) &&
    !keyTimes.before(m.channel, seen, at)
  )
    return {
      ...m,
      mapWire: undefined,
      text: UNENCRYPTED_TEXT,
      rejectedText: body.startsWith(MAP_PREFIX) ? 'Shared map item' : body,
      encryptionState: 'plaintext-rejected',
    };
  if (result?.state !== 'decrypted') return shown(body);
  const { writtenAt } = result;
  return shown(body, {
    encryptionState: result.state,
    // Messages from before there were signatures have neither.
    ...(writtenAt === undefined ? {} : { writtenAt, signature: signedBy(result.signed) }),
  });
}
function forgetMessages(
  connection: SerialAdapter['connection'],
  source: string,
  keys: string[],
  outgoing: string[],
  conversation?: { scope: string; key: string },
  waiting: readonly string[] = [],
) {
  currentPrivate().cancelWhere(row => waiting.includes(row.id));
  messageState!.remove(keys, conversation);
  for (const message of connection.inbox.history)
    if (keys.includes(receivedKey(source, message)))
      connection.forgetReceived(message.device, message.origin, message.messageId);
  for (const id of outgoing)
    if (connection.messaging.history.some(m => m.id === id)) connection.forgetMessage(id);
}
/** Back to the list with Public behind it, instead of opening some other conversation. */
function leaveConversation() {
  element<HTMLTextAreaElement>('message-body').value = '';
  chooseConversation('broadcast', 0);
  app.classList.remove('has-conversation');
}

/** Deletes one sent message's record. It may still go out: this only removes it from here. */
function deleteSent(entry: Outgoing) {
  try {
    forgetMessages(
      current().adapter.connection,
      mode.value,
      [sentKey(mode.value, entry.device, entry.id)],
      [entry.id],
    );
    openDelivery.delete(entry.id);
    messageSignature = '';
    clearError();
    render();
  } catch (e) {
    showError(e);
  }
}

/**
 * A channel lives on the device, so it is removed there first and nothing changes here unless the
 * device commits. Its key stays, so it can be rejoined. Its other messages stop waiting to send.
 */
async function deleteChannel(row: Conversation) {
  const connection = current().adapter.connection,
    source = mode.value,
    device = lastDevice;
  if (!messageState || !recovery.writable || !device)
    throw Error('This tab cannot change message history.');
  const identities = () =>
    channelIdentities(
      source,
      device,
      row.channel,
      connection.messaging.history,
      connection.inbox.history,
    );
  if (identities().uploading) throw Error('Wait for the current upload before deleting.');
  await removeChannelFromDevice(row.channel);
  const { keys, outgoing } = identities();
  currentPrivate().cancelWhere(item => item.channel === row.channel);
  forgetMessages(connection, source, keys, outgoing);
  for (const [savedKey, target] of recentConversations)
    if (target.channel === row.channel) {
      drafts.save(savedKey, '');
      recentConversations.delete(savedKey);
    }
  if (Number(element<HTMLSelectElement>('message-channel').value) === row.channel)
    leaveConversation();
  messageSignature = '';
  clearError();
  render();
}

function askDelete(row: Conversation) {
  if (row.kind === 'channel') {
    const key = encryption?.hasKey(row.channel)
      ? ' Its key stays in this browser, so you can rejoin later.'
      : '';
    void confirmSheet({
      title: `Delete ${row.name}?`,
      body: `Removes this channel from your radio, which stops any of its messages waiting to send, and deletes its messages from this browser. Other people keep their copies.${key}`,
      confirm: 'Delete',
      cancel: 'Keep',
      danger: true,
      blocked: channelBlockReason(),
      run: () => deleteChannel(row),
    });
    return;
  }
  const { keys, outgoing, waiting } = threadIdentities(row.destination, row.channel);
  requestDelete(
    keys,
    outgoing,
    waiting,
    `Deletes the conversation with ${row.name} from this browser only. It comes back if ${row.name} messages you.`,
    { scope: messageScope(mode.value, lastDevice!), key: row.key },
  );
}

/** Who can read this conversation. */
export function privacyOf(destination: string, channel: number) {
  const contact = isDirect(destination)
    ? currentPrivate().contact(lastDevice, destination)
    : undefined;
  if (contact && contact.state !== 'self') return privateText(contact);
  const hasKey = !!encryption?.hasKey(channel);
  return privacyText({
    self: canonicalNode(destination) === canonicalNode(lastDevice ?? ''),
    hasKey,
    open: isPublic(destination, channel),
    team: teamOnAir(),
  });
}

/** Channels where someone uses a different key, by channel ID. Filled in as messages are read. */
const otherKeys = new Map<number, string[]>();
/** Said when people on a channel use a key this browser can't read. */
export function otherKeyNotice(destination: string, channel: number) {
  if (isDirect(destination) || channel === 0) return undefined;
  const senders = otherKeys.get(channel);
  if (!senders?.length || !encryption?.hasKey(channel)) return undefined;
  const who =
    senders.length === 1
      ? `${distinctLabel(
          nodeCache.nodes.find(n => canonicalNode(n.node) === senders[0])?.name,
          senders[0],
          nodeCache.nodes,
        )} uses`
      : `${senders.length} people here use`;
  return `${who} a different key, so you can't read each other. Choose one key, and have everyone else scan its QR code.`;
}

/** Selects a channel the list may not have yet, since the device's own list arrives later. */
function selectChannel(channel: number) {
  const select = element<HTMLSelectElement>('message-channel');
  if (![...select.options].some(o => o.value === String(channel)))
    select.add(new Option(`Channel ${channel}`, String(channel)));
  select.value = String(channel);
}

export function chooseConversation(destination: string, channel = 0) {
  const kind = destination === 'broadcast' ? 'channel' : 'direct';
  if (sendError && currentError() === sendError) clearError();
  sendError = '';
  disarmPhrase();
  if (conversationFilter !== 'all' && conversationFilter !== kind) conversationFilter = kind;
  try {
    if (lastDevice)
      messageState?.reopen(
        messageScope(mode.value, lastDevice),
        conversationKey(destination, channel),
      );
  } catch (e) {
    setMessageStateError(String(e));
  }
  if (draftKey) drafts.save(draftKey, element<HTMLTextAreaElement>('message-body').value);
  element<HTMLInputElement>('message-destination').value = destination;
  selectChannel(channel);
  returning = undefined;
  draftKey = `${mode.value}:${lastDevice ?? ''}:${conversationKey(destination, channel)}`;
  recentConversations.set(draftKey, { destination, channel });
  while (recentConversations.size > 64)
    recentConversations.delete(recentConversations.keys().next().value!);
  element<HTMLTextAreaElement>('message-body').value = drafts.get(draftKey);
  app.classList.add('has-conversation');
  messageSignature = '';
  renderMessages();
}

export function renderMessages() {
  const { connection } = current().adapter;
  if (connection.device) lastDevice = connection.device;
  const scope = `${mode.value}:${lastDevice ?? ''}`;
  const unboundDraft =
    lastScope === `${mode.value}:` ? element<HTMLTextAreaElement>('message-body').value : '';
  if (scope !== lastScope) {
    disarmPhrase();
    if (draftKey) drafts.save(draftKey, element<HTMLTextAreaElement>('message-body').value);
    lastScope = scope;
    setSelectedNode('');
    const back = returning?.scope === scope ? returning : undefined;
    if (back) returning = undefined;
    const target = back ?? { destination: 'broadcast', channel: 0 };
    element<HTMLInputElement>('message-destination').value = target.destination;
    selectChannel(target.channel);
    if (back?.open) app.classList.add('has-conversation');
    draftKey = `${scope}:${conversationKey(target.destination, target.channel)}`;
    element<HTMLTextAreaElement>('message-body').value = drafts.get(draftKey) || unboundDraft;
    messageSignature = '';
  }
  const body = element<HTMLTextAreaElement>('message-body'),
    destination = element<HTMLInputElement>('message-destination');
  const channel = element<HTMLSelectElement>('message-channel');
  const bytes = new TextEncoder().encode(body.value).length,
    ready = connection.sync.state === 'ready';
  // Complete previously persisted local removals after a reload; never replay uploads.
  if (messageState && recovery.writable)
    for (const m of connection.messaging.history) {
      if (m.state !== 'receiving' && messageState.deleted(sentKey(mode.value, m.device, m.id)))
        connection.forgetMessage(m.id);
    }
  if (messageState && recovery.writable)
    for (const m of connection.inbox.history) {
      if (messageState.deleted(receivedKey(mode.value, m)))
        connection.forgetReceived(m.device, m.origin, m.messageId);
    }
  const scroller = element('thread-scroll');
  const attended =
    document.visibilityState === 'visible' &&
    document.hasFocus() &&
    !accessDialog.open &&
    !deleteDialog.open &&
    currentView() === 'comms' &&
    (innerWidth > 720 || app.classList.contains('has-conversation')) &&
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  // Before new messages are recorded, so one that comes in with a new key counts as after it.
  keyTimes.observe(encryption?.requiredChannels ?? []);
  // Key traffic held until this radio is set up is never a message, and neither is a position or a
  // reaction.
  const sources = (['usb', 'demo'] as const).map(source => ({
    source,
    messages: models[source].adapter.connection.inbox.history.filter(
      m =>
        !isPrivateControl(m.payloadHex) &&
        !privateLocations[source].isReceived(m) &&
        !isPublicReaction(m) &&
        !reactions[source].isReceived(m),
    ),
  }));
  const inbox = sources.find(source => source.source === mode.value)!.messages,
    sentNow: Outgoing[] = connection.messaging.history.filter(
      m =>
        !isPrivateControl(m.payloadHex) &&
        !privateLocations[mode.value].isSent(m.id) &&
        !currentReactions().isSent(m.id),
    );
  try {
    messageState?.observe(
      sources,
      attended && lastDevice
        ? {
            source: mode.value,
            device: lastDevice,
            destination: destination.value,
            channel: Number(channel.value),
          }
        : undefined,
    );
    if (lastDevice) messageState?.observeSent(mode.value, lastDevice, sentNow);
    if (messageState) setMessageStateError('');
  } catch (e) {
    setMessageStateError(`Message history: ${String(e)}`);
  }
  const history: Outgoing[] = [
    ...sentNow
      .filter(m => !messageState?.deleted(sentKey(mode.value, m.device, m.id)))
      .map((m): Outgoing => readSent(m, connection.device ?? m.device))
      .filter(m => m.encryptionState !== 'control'),
    ...waitingEntries(),
  ];
  sentMessages = history;
  const received = inbox.filter(m => !messageState?.deleted(receivedKey(mode.value, m)));
  const incoming = received
    .map((m): Incoming => readReceived(m))
    .filter(m => m.encryptionState !== 'control');
  for (const id of new Set(received.map(m => m.channel)))
    otherKeys.set(id, otherKeySenders(incoming, id));
  const knownRadio = knownConfig()?.radio;
  const names = deviceChannels({
    channels: knownRadio?.channels ?? DEFAULT_CHANNELS,
    channelIds: knownRadio?.channelIds ?? DEFAULT_CHANNEL_IDS,
  });
  // A channel removed from the device leaves the list and the counts. Its history stays saved
  // and returns on rejoining. With no device yet the table is unknown, so everything shows.
  const onDevice = (id: number) => !knownRadio || names.some(item => item.id === id);
  const unread = (messageState?.unread(mode.value, inbox) ?? []).filter(m => onDevice(m.channel));
  announce(unread, incoming, names);
  const totalUnread = sources.reduce(
    (n, source) =>
      n +
      (source.source === mode.value
        ? unread.length
        : (messageState?.unread(source.source, source.messages).length ?? 0)),
    0,
  );
  document.title = `${totalUnread ? `(${totalUnread}) ` : ''}Reaper Mesh`;
  text('nav-unread', totalUnread);
  element('nav-unread').hidden = totalUnread === 0;
  const threadUnread = lastDevice
    ? unread.filter(m => inConversation(m, lastDevice!, destination.value, Number(channel.value)))
        .length
    : 0;
  text('jump-new-messages', `${threadUnread} new ${threadUnread === 1 ? 'message' : 'messages'} ↓`);
  element('jump-new-messages').hidden = !threadUnread;
  text('message-management-status', messageStateError);
  element('message-management-status').hidden = !messageStateError;
  // The box stays open while the device takes a message, so the next one can be typed. Only sending
  // waits.
  const uploading = history.some(entry => entry.state === 'receiving');
  destination.disabled = channel.disabled = uploading;
  const selectedChannel = Number(channel.value),
    direct = isDirect(destination.value),
    encryptedRequired = encrypts(destination.value, selectedChannel);
  // Set by the connected board, so a saved conversation without one shows no reminder.
  const onOtherNetworks =
    ready && isPublic(destination.value, selectedChannel) && usesOtherNetworks(connection);
  const signs = signsPublic(destination.value, selectedChannel);
  text(
    'message-other-networks',
    onOtherNetworks ? (signs ? SIGNED_NOT_BRIDGED : OTHER_NETWORKS_REMINDER) : '',
  );
  element('message-other-networks').hidden = !onOtherNetworks;
  const maxBytes = direct
    ? MAX_PRIVATE_TEXT_BYTES
    : encryptedRequired
      ? MAX_CHANNEL_TEXT_BYTES
      : signs
        ? MAX_SIGNED_TEXT_BYTES
        : onOtherNetworks
          ? otherNetworksLimit(connection.sync.config?.label ?? '')
          : 1024;
  const count = element('message-bytes');
  count.hidden = bytes <= maxBytes - Math.min(200, maxBytes / 2);
  count.toggleAttribute('data-over', bytes > maxBytes);
  count.textContent = String(maxBytes - bytes);
  if (channel.dataset.names !== JSON.stringify(names)) {
    const selected = channel.value;
    channel.replaceChildren();
    for (const { id, name } of names) channel.add(new Option(name, String(id)));
    // Keep a conversation on a channel this device no longer has, so its history stays readable.
    if (![...channel.options].some(o => o.value === selected))
      channel.add(new Option(`Channel ${Number(selected).toString(16)}`, selected));
    channel.value = selected;
    channel.dataset.names = JSON.stringify(names);
  }
  if (!onDevice(selectedChannel)) {
    leaveConversation();
    return;
  }
  const key = conversationKey(destination.value, selectedChannel);
  // A direct message's reason needs the connected radio's key, so having none comes first.
  const channelBlock =
    direct && !ready ? undefined : channelSendBlock(destination.value, selectedChannel);
  const sendBlockReason = connection.messaging.sendBlockReason;
  const remoteBlocked =
    destination.value !== connection.device &&
    !!connection.capabilities?.radioVersion &&
    connection.radioInfo?.reason !== 'ready';
  const offNetwork =
    remoteBlocked &&
    (connection.radioInfo?.reason === 'network-not-chosen' ||
      connection.radioInfo?.reason === 'team-key-needed');
  renderThreadPrivate(destination.value);
  text(
    'message-support',
    // The notice above the box says it for a direct message, with what to do about it.
    (element('thread-private').hidden ? channelBlock : undefined) ??
      (!ready
        ? 'Connect a radio to send'
        : (connection.messageBlockReason ??
          (uploading
            ? 'Uploading message…'
            : sendBlockReason
              ? sendBlockReason
              : remoteBlocked
                ? offNetwork
                  ? 'This radio is not on a network, so it sends nothing yet.'
                  : connection.radioInfo?.reason === 'repeater'
                    ? REPEATER_BLOCK
                    : 'Radio unavailable. Check Device, Range and power.'
                : direct && isRepeater(destination.value)
                  ? REPEATER_RECIPIENT
                  : ''))),
  );
  element('message-scan').hidden = !needsKey(destination.value, selectedChannel);
  element('message-network').hidden = !!channelBlock || !ready || !offNetwork;
  const otherKey = otherKeyNotice(destination.value, selectedChannel);
  setNotice('thread-other-key', otherKey, 'warn');
  element('thread-other-key-scan').hidden = !otherKey;
  const sendBlocked =
    !ready ||
    !!channelBlock ||
    !!connection.messageBlockReason ||
    uploading ||
    !destination.value.trim() ||
    !!sendBlockReason ||
    remoteBlocked ||
    (direct && isRepeater(destination.value));
  element<HTMLButtonElement>('message-send').disabled = sendBlocked || !bytes || bytes > maxBytes;
  renderQuickPhrases(sendBlocked);
  const self = canonicalNode(destination.value) === canonicalNode(lastDevice ?? '');
  body.placeholder = self
    ? 'Note to this radio'
    : `${direct ? 'Private message to' : encryptedRequired ? 'Encrypted message to' : 'Message'} ${
        conversationRows.find(row => row.key === key)?.name ?? 'this conversation'
      }`;
  const uiScope = messageScope(mode.value, lastDevice ?? '');
  const visibleThread = (row: { key: string; destination: string; channel: number }) => {
    if (!messageState?.hidden(uiScope, row.key)) return true;
    if (!threadMessages(lastDevice, row.destination, row.channel, history, incoming).length)
      return false;
    // Something new arrived, so it's back for good, even if that message is later deleted.
    if (recovery.writable) {
      try {
        messageState.reopen(uiScope, row.key);
      } catch (e) {
        setMessageStateError(`Message history: ${String(e)}`);
      }
    }
    return true;
  };
  nodeCache.use(lastDevice);
  const rows = conversations(
    lastDevice,
    names,
    nodeCache.nodes,
    history,
    incoming,
    seenOrder,
    isRepeater,
  )
    .filter(visibleThread)
    .filter(row => onDevice(row.channel))
    .map(row =>
      row.kind === 'direct' && row.name === row.destination
        ? { ...row, name: distinctLabel(undefined, row.destination, nodeCache.nodes) }
        : row,
    );
  if (
    !rows.some(row => row.key === key) &&
    destination.value.trim() &&
    !messageState?.hidden(uiScope, key)
  )
    rows.push({
      key,
      destination: destination.value,
      channel: selectedChannel,
      name: destination.value,
      preview: 'New conversation',
      kind: destination.value === 'broadcast' ? 'channel' : 'direct',
    });
  for (const [savedKey, target] of recentConversations) {
    const draft = drafts.get(savedKey);
    if (
      savedKey.startsWith(scope + ':') &&
      draft &&
      onDevice(target.channel) &&
      !rows.some(row => row.key === conversationKey(target.destination, target.channel))
    )
      rows.push({
        key: conversationKey(target.destination, target.channel),
        ...target,
        name: target.destination,
        preview: `Draft: ${draft}`,
        kind: target.destination === 'broadcast' ? 'channel' : 'direct',
      });
  }
  for (let i = 0; i < rows.length; i++) {
    const draft = drafts.get(`${scope}:${rows[i].key}`);
    if (draft) rows[i] = { ...rows[i], preview: `Draft: ${draft}` };
  }
  conversationRows = rows;
  const currentRow = rows.find(row => row.key === key);
  text('conversation-title', currentRow?.name ?? (destination.value || 'New conversation'));
  // An SVG element has no `hidden` property, so toggle the attribute.
  element('conversation-lock').toggleAttribute(
    'hidden',
    !looksEncrypted(destination.value, selectedChannel),
  );
  const isChannel = destination.value === 'broadcast';
  element('conversation-channel-settings').hidden = !isChannel;
  element('conversation-show-map').hidden =
    isChannel ||
    !nodeCache.nodes.find(n => canonicalNode(n.node) === canonicalNode(destination.value))
      ?.position;
  text(
    'conversation-subtitle',
    isChannel || self
      ? privacyOf(destination.value, selectedChannel)
      : `${shortNode(destination.value)}, on ${channelLabel(names, selectedChannel)} · ${privacyOf(destination.value, selectedChannel)}`,
  );
  text(
    'conversation-empty-text',
    isChannel ? 'Anything sent on this channel appears here.' : 'Send the first message.',
  );
  element('conversation-connect').hidden = ready || linkLost();
  const filter = element<HTMLInputElement>('conversation-search').value.trim().toLowerCase();
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-conversation-filter]')) {
    const selected = button.dataset.conversationFilter === conversationFilter;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
    const kind = button.dataset.conversationFilter!;
    const count = rows
      .filter(row => kind === 'all' || row.kind === kind)
      .reduce(
        (sum, row) =>
          sum +
          (lastDevice
            ? unread.filter(m => inConversation(m, lastDevice!, row.destination, row.channel))
                .length
            : 0),
        0,
      );
    const badge = element(`filter-unread-${kind}`);
    badge.textContent = String(count);
    badge.hidden = !count;
    badge.setAttribute('aria-label', `${count} unread messages`);
  }
  const locked = rows.map(row => looksEncrypted(row.destination, row.channel));
  const listSignature =
    JSON.stringify(rows) +
    key +
    filter +
    conversationFilter +
    JSON.stringify(unread) +
    JSON.stringify(locked) +
    recovery.writable;
  const channelList = element('channel-list'),
    directList = element('direct-list');
  if (channelList.dataset.signature !== listSignature) {
    channelList.dataset.signature = directList.dataset.signature = listSignature;
    channelList.replaceChildren();
    directList.replaceChildren();
    const visible = rows.filter(
      row =>
        (conversationFilter === 'all' || row.kind === conversationFilter) &&
        `${row.name} ${row.destination} ${channelLabel(names, row.channel)}`
          .toLowerCase()
          .includes(filter),
    );
    const hasChannels = visible.some(row => row.kind === 'channel'),
      hasDirect = visible.some(row => row.kind === 'direct');
    element('channel-list-heading').hidden = !hasChannels || conversationFilter !== 'all';
    element('direct-list-heading').hidden = !hasDirect || conversationFilter !== 'all';
    text(
      'conversation-search-empty',
      filter
        ? 'No matching conversations. Try another name, channel or radio ID.'
        : conversationFilter === 'direct'
          ? 'No direct conversations yet. Press Message on someone in Nodes to start one.'
          : 'No conversations to show.',
    );
    element('conversation-search-empty').hidden = visible.length !== 0;
    const renderRow = (row: (typeof rows)[number], list: HTMLElement) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'conversation-row';
      button.classList.toggle('is-selected', row.key === key);
      button.setAttribute('aria-pressed', String(row.key === key));
      const content = document.createElement('span');
      content.className = 'conversation-summary';
      const name = document.createElement('strong');
      name.textContent = row.name;
      name.title = row.kind === 'direct' ? `${row.name} (${row.destination})` : row.name;
      const preview = document.createElement('span');
      preview.textContent =
        row.kind === 'direct' && row.channel !== 0
          ? `${channelLabel(names, row.channel)} · ${row.preview}`
          : row.preview;
      content.append(name, preview);
      button.append(icon(row.kind === 'channel' ? 'hash' : 'user'), content);
      if (looksEncrypted(row.destination, row.channel))
        button.append(icon('lock', { label: 'Encrypted', className: 'row-lock' }));
      const count = lastDevice
        ? unread.filter(m => inConversation(m, lastDevice!, row.destination, row.channel)).length
        : 0;
      if (count) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = String(count);
        badge.setAttribute('aria-label', `${count} unread ${count === 1 ? 'message' : 'messages'}`);
        button.append(badge);
      }
      button.addEventListener('click', () => chooseConversation(row.destination, row.channel));
      const item = document.createElement('div');
      item.className = 'conversation-item';
      item.append(button);
      if (canDeleteConversation(row) && messageState && recovery.writable) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'round compact row-delete';
        remove.setAttribute('aria-label', `Delete ${row.name}`);
        remove.title = `Delete ${row.name}`;
        remove.append(icon('trash-2'));
        remove.addEventListener('click', () => askDelete(row));
        item.append(remove);
      }
      list.append(item);
    };
    for (const row of visible) renderRow(row, row.kind === 'channel' ? channelList : directList);
  }
  const messages = threadMessages(
    lastDevice,
    destination.value,
    selectedChannel,
    history,
    incoming,
    seenOrder,
  );
  element<HTMLButtonElement>('clear-conversation').disabled =
    !messageState ||
    !recovery.writable ||
    !lastDevice ||
    messages.length === 0 ||
    messages.some(m => m.entry?.state === 'receiving');
  const signature =
    scope +
    key +
    ready +
    sendBlocked +
    JSON.stringify(messages) +
    mapWorkspace.messageVersion +
    [...openDelivery].join() +
    [...shownRejected].join() +
    [...checkResults].join() +
    choosingFor +
    currentReactions().revision +
    currentPrivate().revision;
  element('conversation-empty').hidden = messages.length > 0;
  if (signature === messageSignature) return;
  messageSignature = signature;
  const stick =
    scrollToNewest || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  scrollToNewest = false;
  const thread = element('message-history');
  // Drawing the thread again must not lose the keyboard's place among the reactions.
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
    '[data-reaction]',
  )?.dataset;
  const focusedRow = focused && document.activeElement!.closest<HTMLElement>('li')?.dataset.key;
  const focusedReaction = focused?.reaction;
  thread.replaceChildren();
  for (const m of messages) {
    const row = document.createElement('li');
    row.className = `message-row ${m.direction}`;
    row.dataset.key = m.key;
    const other =
      m.direction === 'incoming' && !m.received?.payloadHex
        ? otherMessage(m.origin, m.text)
        : undefined;
    if (m.direction === 'incoming' && destination.value === 'broadcast') {
      const sender = document.createElement('span');
      sender.className = 'message-sender';
      sender.textContent = other
        ? `${plainName(other.name) || 'Unknown'} via ${other.network}`
        : distinctLabel(
            nodeCache.nodes.find(n => canonicalNode(n.node) === canonicalNode(m.origin))?.name,
            m.origin,
            nodeCache.nodes,
          );
      if (other) sender.title = 'Anyone on that network can use any name.';
      row.append(sender);
    }
    const state = (m.received ?? m.entry)?.encryptionState;
    const note = state?.startsWith('private-')
      ? PRIVATE_NOTES[state.slice(8) as keyof typeof PRIVATE_NOTES]
      : state === 'not-kept'
        ? "Private message you sent. Its words aren't kept here any more."
        : state && state !== 'decrypted'
          ? CRYPTO_NOTES[state]
          : undefined;
    const mapCard = m.mapWire
      ? mapWorkspace.messageCard(
          m.mapWire,
          m.received
            ? {
                origin: canonicalNode(m.received.origin),
                channel: m.received.channel,
                destination: m.received.destination ?? 'broadcast',
                ...(m.received.payloadHex
                  ? { ciphertext: m.received.payloadHex }
                  : { text: m.mapWire }),
              }
            : undefined,
        )
      : undefined;
    // A sent message opens its delivery details. A map card has its own buttons, so it stays a div.
    const entry = m.entry;
    const bubble = document.createElement(entry && !mapCard ? 'button' : 'div');
    bubble.className = 'message-bubble';
    if (bubble instanceof HTMLButtonElement) bubble.type = 'button';
    if (!note && m.received?.signature === 'different') {
      const line = document.createElement('p');
      line.className = 'message-note message-doubt';
      line.append(icon('circle-alert'), notFromText(personName(m.origin)));
      bubble.append(line);
    }
    if (note) {
      const line = document.createElement('p');
      line.className = 'message-note';
      line.append(icon('lock'), note);
      bubble.append(line);
      if (m.received?.rejectedText) bubble.append(...rejectedParts(m.key, m.received.rejectedText));
    } else if (mapCard) bubble.append(mapCard);
    else {
      const content = document.createElement('p');
      content.className = 'message-text';
      content.textContent = other?.text ?? m.text;
      bubble.append(content);
    }
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    if ((m.received ?? m.entry)?.isPrivate)
      meta.append(icon('lock', { className: 'meta-lock' }), 'Private ·');
    else if (state === 'decrypted')
      meta.append(icon('lock', { label: 'Encrypted', className: 'meta-lock' }));
    meta.append(...signatureParts(m.received));
    const waiting = m.entry?.state === 'waiting';
    const at =
      m.entry?.at ??
      messageState?.time(
        m.received
          ? receivedKey(mode.value, m.received)
          : sentKey(mode.value, lastDevice!, m.entry!.id),
      );
    if (m.received?.late) meta.append('Received while disconnected ·');
    if (at !== undefined) {
      const time = document.createElement('time');
      time.dateTime = new Date(at).toISOString();
      time.textContent = messageTime(at);
      time.title = new Date(at).toLocaleString();
      meta.append(time);
    }
    const written = m.received && writtenNote(m.received.writtenAt, at);
    if (written)
      meta.append(
        written === 'earlier'
          ? `· Written ${messageTime(m.received!.writtenAt!)}`
          : '· Their clock is ahead',
      );
    if (entry) {
      meta.append(deliveryIcon(entry));
      (bubble instanceof HTMLButtonElement ? bubble : meta).addEventListener('click', () => {
        if (openDelivery.has(entry.id)) openDelivery.delete(entry.id);
        else openDelivery.add(entry.id);
        renderMessages();
      });
    }
    bubble.append(meta);
    const reactable = m.received && !note && canReact(m.received) ? m.received : undefined;
    if (reactable) {
      const line = document.createElement('div');
      line.className = 'message-line';
      line.append(bubble, reactButton(m.key, sendBlocked));
      row.append(line);
      if (choosingFor === m.key && !sendBlocked) row.append(reactionChoice(reactable, m.key));
    } else row.append(bubble);
    row.append(...reactionParts(m.key, isChannel, reactable, sendBlocked));
    if (entry && (waiting || openDelivery.has(entry.id))) {
      const detail = document.createElement('div');
      detail.className = 'delivery-detail';
      const label = document.createElement('span');
      label.textContent = deliveryOf(entry, personName(entry.destination)).label;
      detail.append(label);
      if (waiting) {
        detail.append(...waitingActions(entry));
        row.append(detail);
        thread.append(row);
        continue;
      }
      const reached = entry.state === 'acknowledged' || !!entry.result;
      if (reached && entry.isPrivate && entry.reason !== 'local-delivery') {
        const names = routeNames(entry);
        if (names || entry.trace) {
          const line = document.createElement('span');
          line.className = 'delivery-route';
          line.textContent = names
            ? routeLine(names, personName(entry.destination))
            : ROUTE_UNKNOWN;
          detail.append(line);
        } else if (!preferences.showRoutes && connection.supportsRoutePaths)
          detail.append(smallButton('Show routes', () => void offerRoutes()));
      }
      if (entry.state === 'unknown') {
        const check = document.createElement('button');
        check.type = 'button';
        check.className = 'compact';
        check.textContent = 'Check';
        check.disabled = !ready;
        // This can only read: it asks the device about the message and never sends it again.
        check.addEventListener('click', () => {
          try {
            checkResults.set(
              entry.id,
              current().adapter.recoverMessage(entry.id)
                ? 'Asked the radio. This changes if it still knows the message.'
                : "The radio restarted since this was sent, so it can't say what happened to it.",
            );
            renderMessages();
          } catch (e) {
            showError(e);
          }
        });
        detail.append(check);
        const answer = checkResults.get(entry.id);
        if (answer) {
          const line = document.createElement('span');
          line.setAttribute('role', 'status');
          line.textContent = answer;
          detail.append(line);
        }
      }
      if (!m.mapWire && !note) {
        if (deliveryOf(entry).again && canSendAgain(entry))
          detail.append(smallButton('Send again', () => sendAgain(entry, m.text), sendBlocked));
        detail.append(smallButton('Copy', () => void copyMessage(m.text)));
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'compact';
      remove.textContent = 'Delete';
      remove.disabled = entry.state === 'receiving' || !messageState || !recovery.writable;
      remove.addEventListener('click', () => deleteSent(entry));
      detail.append(remove);
      row.append(detail);
    }
    thread.append(row);
  }
  if (focusedRow !== undefined) {
    const row = [...thread.children].find(item => (item as HTMLElement).dataset.key === focusedRow);
    (
      row?.querySelector<HTMLElement>(`[data-reaction="${focusedReaction}"]`) ??
      row?.querySelector<HTMLElement>('[data-reaction]')
    )?.focus({ preventScroll: true });
  }
  if (stick)
    requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight;
    });
}

/** What a message's signature shows, and a way to get the key it needs. */
function signatureParts(m: Incoming | undefined) {
  const state = m?.signature;
  if (!m || !state || state === 'different' || state === 'locked') return [];
  const label = document.createElement('span');
  label.textContent = SIGNATURE_LABELS[state];
  label.title = SIGNATURE_HELP[state];
  const signed = state === 'verified' || state === 'known';
  const parts: (Node | string)[] = [
    ...(signed ? [icon('shield-check', { className: 'meta-lock' })] : []),
    label,
    ' ·',
  ];
  // On a private channel the app asks for it by itself.
  if (state !== 'unknown' || m.channel !== 0) return parts;
  const contact = currentPrivate().contact(m.device, m.origin);
  if (contact.asked && !contact.canAsk) return parts;
  if (contact.state === 'waiting')
    parts.unshift(
      smallButton('Get their key', () => {
        try {
          currentPrivate().askForKey(m.device, m.origin);
          clearError();
        } catch (e) {
          showError(e);
        }
        render();
      }),
    );
  return parts;
}

function smallButton(label: string, action: () => void, disabled = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'compact';
  button.textContent = label;
  button.disabled = disabled;
  button.addEventListener('click', action);
  return button;
}

// ---- Reactions (D84) ----

function chooseReaction(m: Incoming, code: number) {
  choosingFor = '';
  try {
    currentReactions().react(m.device, receivedTarget(m), code);
    clearError();
    render();
  } catch (e) {
    showError(e);
  }
}
function reactButton(key: string, disabled: boolean) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'round react-button';
  button.title = 'React';
  button.setAttribute('aria-label', 'React');
  button.setAttribute('aria-expanded', String(choosingFor === key && !disabled));
  button.dataset.reaction = 'open';
  button.disabled = disabled;
  button.append(icon('smile-plus'));
  button.addEventListener('click', () => {
    choosingFor = choosingFor === key ? '' : key;
    renderMessages();
  });
  return button;
}
function reactionChoice(m: Incoming, key: string) {
  const own = currentReactions().on(m.device, key)?.own?.code;
  const group = document.createElement('div');
  group.className = 'reaction-choice';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Choose a reaction');
  for (const { code, emoji, name } of REACTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'round';
    button.textContent = emoji;
    button.title = name;
    button.setAttribute('aria-label', name);
    button.setAttribute('aria-pressed', String(own === code));
    button.dataset.reaction = `choose-${code}`;
    button.addEventListener('click', () => chooseReaction(m, code));
    group.append(button);
  }
  group.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    choosingFor = '';
    renderMessages();
  });
  return group;
}
/** The reactions on a message, and what became of this radio's own. */
function reactionParts(
  key: string,
  named: boolean,
  m: Incoming | undefined,
  disabled: boolean,
): HTMLElement[] {
  const shown: ShownReactions | undefined = currentReactions().on(lastDevice, key);
  if (!shown) return [];
  const { all, own } = shown;
  const parts: HTMLElement[] = [];
  if (all.length) {
    const list = document.createElement('div');
    list.className = 'reactions';
    for (const { code, nodes } of all) {
      const { emoji, name } = reactionOf(code)!;
      const mine = own?.code === code;
      const people = nodes.map(node =>
        canonicalNode(node) === canonicalNode(lastDevice ?? '') ? 'You' : personName(node),
      );
      const chip = document.createElement(m ? 'button' : 'span');
      chip.className = 'reaction';
      chip.dataset.own = String(mine);
      const label = `${name}: ${people.join(', ')}`;
      chip.title = label;
      const face = document.createElement('span');
      face.textContent = emoji;
      face.setAttribute('role', 'img');
      face.setAttribute('aria-label', name);
      chip.append(face);
      // In a direct conversation there is only one other person it can be from.
      if (people.length > 1) chip.append(String(people.length));
      else if (named) chip.append(people[0]);
      if (chip instanceof HTMLButtonElement && m) {
        chip.type = 'button';
        chip.disabled = disabled;
        chip.dataset.reaction = `chip-${code}`;
        chip.setAttribute('aria-label', label);
        chip.setAttribute('aria-pressed', String(mine));
        chip.addEventListener('click', () => chooseReaction(m, code));
      }
      list.append(chip);
    }
    parts.push(list);
  }
  if (own && own.state !== 'sent') {
    const line = document.createElement('div');
    line.className = 'delivery-detail';
    const label = document.createElement('span');
    const removing = own.code === NO_REACTION;
    label.textContent =
      own.state === 'failed'
        ? removing
          ? 'Your reaction may still show for others.'
          : 'Your reaction may not have arrived.'
        : removing
          ? 'Removing your reaction…'
          : 'Sending your reaction…';
    line.append(label);
    if (own.state === 'failed' && m) {
      line.append(smallButton('Try again', () => chooseReaction(m, own.code), disabled));
      if (!removing)
        line.append(smallButton('Remove', () => chooseReaction(m, NO_REACTION), disabled));
    }
    parts.push(line);
  }
  return parts;
}

/** A message held back by a changed key goes only when the person says so. */
function waitingActions(entry: Outgoing) {
  const act = (action: () => void) => () => {
    try {
      action();
      clearError();
    } catch (e) {
      showError(e);
    }
    render();
  };
  const ready = currentPrivate().contact(lastDevice, entry.destination).state === 'ready';
  return [
    ...(entry.waiting === 'held' && ready
      ? [
          smallButton(
            'Send now',
            act(() => currentPrivate().release(entry.id)),
          ),
        ]
      : []),
    smallButton(
      'Cancel',
      act(() => currentPrivate().cancel(entry.id)),
    ),
  ];
}

/** A hidden unencrypted message can still be opened, since it may be a call for help. */
function rejectedParts(key: string, body: string) {
  const shown = shownRejected.has(key);
  const content = document.createElement('p');
  content.className = 'message-text';
  content.textContent = body;
  return [
    ...(shown ? [content] : []),
    smallButton(shown ? 'Hide' : 'Show', () => {
      if (shown) shownRejected.delete(key);
      else shownRejected.add(key);
      renderMessages();
    }),
  ];
}

function sendAgain(entry: Outgoing, body: string) {
  try {
    if (!canSendAgain(entry)) throw new Error('This was encrypted, so it is not sent again here.');
    sendText(body);
    clearError();
  } catch (e) {
    sendFailed(e);
  }
  render();
}

async function copyMessage(body: string) {
  try {
    await navigator.clipboard.writeText(body);
  } catch {
    showError('This browser blocked copying.');
  }
}

function sendFailed(e: unknown) {
  sendError = e instanceof Error ? e.message : String(e);
  showError(e);
}

function sendText(body: string) {
  const destination = element<HTMLInputElement>('message-destination').value,
    channel = Number(element<HTMLSelectElement>('message-channel').value);
  sendOver(body, destination, channel);
  scrollToNewest = true;
}

let phrasesSignature = '';
function renderQuickPhrases(blocked: boolean) {
  const signature = `${armedPhrase}|${blocked}`;
  if (signature === phrasesSignature) return;
  phrasesSignature = signature;
  element('quick-phrases').replaceChildren(
    ...QUICK_PHRASES.map(phrase => {
      const button = document.createElement('button');
      const armed = armedPhrase === phrase;
      button.type = 'button';
      button.disabled = blocked;
      button.classList.toggle('is-armed', armed);
      button.textContent = armed ? 'Tap to send' : phrase;
      button.setAttribute('aria-label', armed ? `Tap again to send ${phrase}` : phrase);
      button.addEventListener('click', () => {
        clearTimeout(armTimer);
        if (armedPhrase !== phrase) {
          armedPhrase = phrase;
          armTimer = setTimeout(() => {
            armedPhrase = undefined;
            render();
          }, ARM_MS);
          render();
          return;
        }
        armedPhrase = undefined;
        try {
          sendText(phrase);
          clearError();
        } catch (e) {
          sendFailed(e);
        }
        render();
      });
      return button;
    }),
  );
}

const announcer = new Announcer();

/** Notifies about messages that arrived since the last look, while the portal is out of sight. */
function announce(
  unread: readonly Incoming[],
  decoded: readonly (Incoming & { text: string; mapWire?: string })[],
  channels: ReturnType<typeof deviceChannels>,
) {
  if (!lastDevice) return;
  const keyOf = (m: Incoming) => receivedKey(mode.value, m);
  const fresh = new Set(announcer.fresh(messageScope(mode.value, lastDevice), unread.map(keyOf)));
  if (!fresh.size || !away() || preferences.notifications === 'off') return;
  const alerts = decoded
    .filter(m => fresh.has(keyOf(m)) && m.encryptionState !== OPEN_REJECTED)
    .map(m =>
      alertFor(
        {
          ...m,
          text:
            (m.signature === 'different' ? 'May not be from them. ' : '') +
            (m.mapWire ? 'Shared a map item' : m.text),
        },
        { channels, nodes: nodeCache.nodes },
        preferences.notifications,
      ),
    )
    .filter((alert): alert is Alert => !!alert);
  showAlerts(alerts, alert => {
    chooseConversation(alert.destination, alert.channel);
    setView('comms');
    render();
  });
}

export function renderInbox() {
  const { inbox, capabilities, sync } = current().adapter.connection;
  const problem = sync.state === 'ready' ? inbox.error : undefined;
  // The list has it on a wide screen, and the conversation on a narrow one, where the list is hidden.
  text('inbox-status', problem ?? '');
  text('inbox-list-status', problem ?? '');
  element('inbox-gap').hidden = !inbox.gap;
  text(
    'inbox-gap-text',
    `Some messages were missed while disconnected. Your radio only keeps the latest ${capabilities?.inboxCapacity ?? 'few'}.`,
  );
}

export function initMessages() {
  autosizeComposer();
  onLocalAppStop(() => {
    disposeMessageState();
    deletePlan = undefined;
    recentConversations.clear();
  });
  deleteDialog.addEventListener('close', () => {
    const plan = deletePlan;
    deletePlan = undefined;
    if (deleteDialog.returnValue !== 'delete' || !plan) return;
    try {
      if (
        mode.value !== plan.source ||
        lastDevice !== plan.device ||
        current().adapter.connection !== plan.connection
      )
        throw Error('The radio changed. Select the conversation again before deleting.');
      if (
        plan.outgoing.some(
          id => plan.connection.messaging.history.find(m => m.id === id)?.state === 'receiving',
        )
      )
        throw Error('Wait for the current upload before deleting.');
      forgetMessages(
        plan.connection,
        plan.source,
        plan.keys,
        plan.outgoing,
        plan.conversation,
        plan.waiting,
      );
      if (plan.clearDraft) {
        drafts.save(plan.clearDraft, '');
        recentConversations.delete(plan.clearDraft);
        if (plan.clearDraft === draftKey) leaveConversation();
      }
      messageSignature = '';
      clearError();
      render();
    } catch (e) {
      showError(e);
    }
  });
  // Taking focus from the message box would bring the rail back and move the button before the tap
  // lands, so buttons beside the box leave its focus alone.
  element('message-form').addEventListener('mousedown', event => {
    if ((event.target as Element).closest('button')) event.preventDefault();
  });
  element('back-conversations').addEventListener('click', () =>
    app.classList.remove('has-conversation'),
  );
  element('conversation-connect').addEventListener('click', () => connectAction());
  element('inbox-gap-dismiss').addEventListener('click', () => {
    current().adapter.connection.dismissInboxGap();
    render();
  });
  for (const id of ['message-scan', 'thread-other-key-scan'])
    element(id).addEventListener('click', () => openPage('channel-scan'));
  element('message-network').addEventListener('click', () => openPage('network'));
  element('conversation-search').addEventListener('input', renderMessages);
  document.addEventListener('map-message-change', renderMessages);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-conversation-filter]')) {
    button.addEventListener('click', () => {
      conversationFilter = button.dataset.conversationFilter as typeof conversationFilter;
      element('conversation-results').scrollTop = 0;
      renderMessages();
    });
  }
  const closeMenu = bindMenu(
    element<HTMLButtonElement>('conversation-options'),
    element('conversation-options-menu'),
  );
  element('clear-conversation').addEventListener('click', () => {
    closeMenu();
    if (!lastDevice) return;
    const { messages, keys, outgoing, waiting } = threadIdentities(
      element<HTMLInputElement>('message-destination').value,
      Number(element<HTMLSelectElement>('message-channel').value),
    );
    requestDelete(
      keys,
      outgoing,
      waiting,
      `Delete the ${messages.length + waiting.length} messages in this conversation from this browser? The conversation stays in your list.`,
    );
  });
  element('conversation-channel-settings').addEventListener('click', () => {
    closeMenu();
    openChannel(Number(element<HTMLSelectElement>('message-channel').value));
  });
  element('conversation-verify').addEventListener('click', () => {
    closeMenu();
    scanContact();
  });
  element('conversation-show-map').addEventListener('click', () => {
    closeMenu();
    selectNode(element<HTMLInputElement>('message-destination').value, { focusMap: true });
  });
  element('jump-new-messages').addEventListener('click', () => {
    const node = element('thread-scroll');
    node.scrollTop = node.scrollHeight;
    render();
  });
  element('message-body').addEventListener('input', () => {
    drafts.save(draftKey, element<HTMLTextAreaElement>('message-body').value);
    renderMessages();
  });
  element('message-body').addEventListener('keydown', event => {
    const e = event as KeyboardEvent;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!element<HTMLButtonElement>('message-send').disabled)
        element<HTMLFormElement>('message-form').requestSubmit();
    }
  });
  element('message-form').addEventListener('submit', event => {
    event.preventDefault();
    if (element<HTMLButtonElement>('message-send').disabled) return;
    try {
      sendText(element<HTMLTextAreaElement>('message-body').value);
      element<HTMLTextAreaElement>('message-body').value = '';
      drafts.save(draftKey, '');
      clearError();
      render();
    } catch (e) {
      sendFailed(e);
    }
  });
}
