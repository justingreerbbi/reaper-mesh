// The walkthrough's screens: the welcome, the question about a radio, and the step card.
import { bluetooth, clearError, current, openLink, mode, render, showError } from './app-state.ts';
import { startChannel } from './channels-ui.ts';
import { saveConfig, settledMessage } from './config-save.ts';
import { connectDemo, endSession, inSession, linkState } from './connection-ui.ts';
import { drawDeviceArt } from './device-art.ts';
import { element, text } from './dom.ts';
import {
  CONNECT_STEP,
  GUIDE_LINK,
  GUIDE_LINK_DETAIL,
  GuideWatch,
  INSTALL_TEXT,
  RADIO_QUESTION,
  SKIP_LABEL,
  beginGuide,
  guideCard,
  passPart,
  stepLabel,
  welcomeText,
  type GuideAction,
  type GuideCard,
  type GuideState,
} from './getting-started.ts';
import { guide, guideRuns, guideWelcomes, loadGuide, setGuide } from './guide.ts';
import { fieldMap } from './map-ui.ts';
import { chooseConversation, lastDeviceId, sentMessages } from './messages-ui.ts';
import { openPage, setView } from './nav.ts';
import { networkChoice } from './network-ui.ts';
import { openSection } from './settings-ui.ts';
import { writableConfig } from './settings-draft.ts';
import { channelList } from '../../packages/protocol/radio-config.ts';
import type { Config } from '../../packages/agent-core/sync.ts';

const watch = new GuideWatch();
let shownCard = '';
let shownWelcome = '';
let saving = false;

const change = (next: GuideState) => {
  setGuide(next);
  render();
};
const skip = () => change({ ...guide(), stage: 'skipped' });

function begin() {
  watch.reset();
  setGuide(beginGuide());
  // The first step is on the connect screen, which is hidden while looking around without a device.
  if (linkState() === 'ready') {
    setView('comms');
    render();
  } else void endSession();
}

function button(label: string, action: () => void, primary = false) {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  if (primary) control.className = 'primary';
  control.addEventListener('click', action);
  return control;
}

/** The one screen that covers the connect screen: the welcome, the question or the install note. */
function welcomeScreen(): 'welcome' | 'question' | 'install' | undefined {
  if (guideWelcomes()) return 'welcome';
  if (!guideRuns()) return undefined;
  const { radio } = guide();
  return radio === 'ready' ? undefined : radio === 'board' ? 'install' : 'question';
}

function drawWelcome(screen: ReturnType<typeof welcomeScreen>) {
  const connect = element('connect-screen');
  const root = element('guide-welcome');
  connect.toggleAttribute('data-guide', !!screen);
  root.hidden = !screen;
  if ((screen ?? '') === shownWelcome) return;
  shownWelcome = screen ?? '';
  root.replaceChildren();
  if (!screen) return;
  const title = document.createElement('h1');
  title.className = 'hero-title';
  title.tabIndex = -1;
  const body = document.createElement('p');
  body.className = 'muted';
  if (screen === 'welcome') {
    const words = welcomeText('This browser');
    title.textContent = words.title;
    body.textContent = words.body;
    const art = document.createElement('div');
    art.className = 'device-art';
    drawDeviceArt(art, 'REAPER', 'Hello', true);
    root.append(
      art,
      title,
      body,
      button(words.start, () => change(beginGuide()), true),
      button(words.skip, skip),
    );
  } else if (screen === 'question') {
    title.textContent = RADIO_QUESTION.title;
    root.append(
      title,
      button(RADIO_QUESTION.ready, () => change({ ...guide(), radio: 'ready' }), true),
      button(RADIO_QUESTION.board, () => change({ ...guide(), radio: 'board' })),
      button(RADIO_QUESTION.none, connectDemo),
      button(SKIP_LABEL, skip),
    );
  } else {
    title.textContent = INSTALL_TEXT.title;
    body.textContent = INSTALL_TEXT.body;
    const link = document.createElement('a');
    link.className = 'button-link';
    link.href = '../flash/';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Open the installer';
    root.append(
      title,
      body,
      link,
      button(INSTALL_TEXT.done, () => change({ ...guide(), radio: 'ready' })),
      button(SKIP_LABEL, skip),
    );
  }
  // What had the focus is gone, except on opening the page, where nothing had it.
  if (screen !== 'welcome') title.focus({ preventScroll: true });
}

function renderConnectStep() {
  const step = guideRuns() && guide().radio === 'ready';
  const usb = 'serial' in navigator;
  text(
    'connect-title',
    step ? stepLabel(CONNECT_STEP.step, CONNECT_STEP.title) : 'No device connected',
  );
  text(
    'connect-text',
    !step
      ? 'Connect to your Reaper device to get started.'
      : usb && bluetooth
        ? CONNECT_STEP.both
        : usb
          ? CONNECT_STEP.usb
          : bluetooth
            ? CONNECT_STEP.bluetooth
            : CONNECT_STEP.none,
  );
  element('guide-connect-skip').hidden = !step;
}

async function save(edit: (config: Config) => Config) {
  const model = current();
  const { connection } = model.adapter;
  if (saving) return;
  if (model.pending || connection.writeBlockReason) {
    showError(connection.writeBlockReason ?? 'Wait for the last save to finish.');
    return;
  }
  saving = true;
  clearError();
  render();
  try {
    const outcome = await saveConfig(model, edit(writableConfig(connection)));
    if (outcome !== 'committed') showError(settledMessage[outcome]);
  } catch (error) {
    showError(error);
  } finally {
    saving = false;
    render();
  }
}

const finish = () => setGuide({ ...guide(), stage: 'done' });
const ACTIONS: Record<GuideAction, () => void> = {
  general: () => openSection('identity'),
  'pass-name': () => change(passPart(guide(), 'name')),
  network: () => openPage('network'),
  'radio-on': () =>
    void save(config =>
      config.radio ? { ...config, radio: { ...config.radio, mode: 'mesh' } } : config,
    ),
  'be-found': () =>
    void save(config =>
      config.discovery ? { ...config, discovery: { ...config.discovery, respond: true } } : config,
    ),
  'stay-hidden': () => change(passPart(guide(), 'found')),
  public: () => {
    setView('comms');
    chooseConversation('broadcast');
    element('message-body').focus();
  },
  nodes: () => setView('nodes'),
  channel: startChannel,
  later: () => change({ ...guide(), private: true }),
  map: () => {
    finish();
    setView('map');
  },
  location: () => {
    finish();
    openPage('location');
  },
  range: () => {
    finish();
    openPage('field-test');
  },
  finish,
};

function drawCard(card: GuideCard | undefined) {
  const signature = card ? `${card.id}:${card.text}:${saving}` : '';
  if (signature === shownCard) return;
  const resized = !signature !== !shownCard || card?.id !== shownCard.split(':')[0];
  shownCard = signature;
  element('guide-card').hidden = !card;
  if (resized) fieldMap.invalidate();
  if (!card) return;
  text('guide-title', stepLabel(card.step, card.title));
  text('guide-text', card.text);
  element('guide-actions').replaceChildren(
    ...card.actions.map(({ id, label }, index) => {
      const control = button(
        label,
        () => {
          ACTIONS[id]();
          render();
        },
        index === 0,
      );
      control.classList.add('compact');
      control.disabled = saving;
      return control;
    }),
  );
  if (!card.step) return;
  const leave = button('Skip', skip);
  leave.classList.add('compact');
  leave.setAttribute('aria-label', SKIP_LABEL);
  element('guide-actions').append(leave);
}

export function renderGuide() {
  drawWelcome(inSession() ? undefined : welcomeScreen());
  renderConnectStep();
  const { connection } = current().adapter;
  const config = linkState() === 'ready' ? connection.sync.config : undefined;
  const device = lastDeviceId();
  if (config && device) {
    const next = watch.look(
      guide(),
      `${mode.value}:${device}`,
      sentMessages.filter(row => row.destination !== device),
      config.radio ? channelList(config.radio).map(row => row.id) : [],
    );
    if (next) setGuide(next);
  }
  drawCard(
    guideCard(guide(), config, {
      networkUnset: networkChoice()?.chosen === false,
      bluetooth: openLink.transport === 'ble' && mode.value !== 'demo',
    }),
  );
}

export function initGuide() {
  loadGuide();
  text('guide-open', GUIDE_LINK);
  text('guide-again-title', GUIDE_LINK);
  text('guide-again-detail', GUIDE_LINK_DETAIL);
  text('guide-connect-skip', SKIP_LABEL);
  element('guide-open').addEventListener('click', begin);
  element('guide-again').addEventListener('click', begin);
  element('guide-connect-skip').addEventListener('click', skip);
}
