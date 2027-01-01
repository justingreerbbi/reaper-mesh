// The Share my location page (D76), and the reminders elsewhere that it is on.
import {
  MAX_TARGETS,
  targetKey,
  type LocationTarget,
} from '../../packages/agent-core/private-location.ts';
import type { Precision } from '../../packages/protocol/private-location.ts';
import {
  DEFAULT_CHANNEL_IDS,
  DEFAULT_CHANNELS,
  channelList,
} from '../../packages/protocol/radio-config.ts';
import {
  current,
  currentLocations,
  currentPrivate,
  encryption,
  knownConfig,
  recovery,
  render,
  showError,
} from './app-state.ts';
import { element, text } from './dom.ts';
import { formatAgo } from './geo.ts';
import { locationProblem } from './location.ts';
import { announcesPosition, stopAnnouncing, tickPrivateLocation } from './location-share.ts';
import {
  joinNames,
  LOCATION_INTRO,
  LOCATION_LIMITS,
  NO_PIN_HINT,
  LOCATION_OPEN_WARNING,
  LOCATION_STILL_OPEN,
  NOBODY_YET,
  PRECISION_CHOICES,
  TIME_CHOICES,
} from './location-words.ts';
import { lastDeviceId, messageTime } from './messages-ui.ts';
import { isShowing, onPageChange, openPage } from './nav.ts';
import { personName } from './private-ui.ts';
import { isRepeater } from './repeater-ui.ts';
import { setNotice } from './ui.ts';

const chosen = new Map<string, LocationTarget>();
let busy = false;
let targetSignature = '';
let error = '';

const channels = () => {
  const radio = knownConfig()?.radio;
  return channelList({
    channels: radio?.channels ?? DEFAULT_CHANNELS,
    channelIds: radio?.channelIds ?? DEFAULT_CHANNEL_IDS,
  });
};
const targetName = (target: LocationTarget) =>
  target.kind === 'person'
    ? personName(target.node)
    : (channels().find(row => row.id === target.channel)?.name ?? 'a removed channel');

/** Private channels with their key here, then people whose key this app knows. Never Public. */
function choices(): LocationTarget[] {
  return [
    ...channels()
      .filter(row => row.id !== 0 && encryption?.hasKey(row.id))
      .map(row => ({ kind: 'channel' as const, channel: row.id })),
    ...currentPrivate()
      .people(lastDeviceId())
      .filter(node => !isRepeater(node))
      .map(node => ({ kind: 'person' as const, node })),
  ];
}

export function tickLocation() {
  try {
    tickPrivateLocation();
  } catch (problem) {
    showError(problem);
  }
}

function renderTargets(options: readonly LocationTarget[]) {
  const keys = options.map(targetKey);
  for (const key of chosen.keys()) if (!keys.includes(key)) chosen.delete(key);
  const signature = JSON.stringify(options.map(row => [targetKey(row), targetName(row)]));
  if (signature !== targetSignature) {
    targetSignature = signature;
    element('location-targets').replaceChildren(
      ...options.map(target => {
        const key = targetKey(target);
        const row = document.createElement('label');
        row.className = 'toggle-row';
        const words = document.createElement('span');
        const name = document.createElement('span');
        name.textContent = targetName(target);
        const kind = document.createElement('small');
        kind.className = 'muted';
        kind.textContent =
          target.kind === 'person' ? 'Only this person' : 'Everyone with this channel’s key';
        words.append(name, kind);
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.target = key;
        box.checked = chosen.has(key);
        box.addEventListener('change', () => {
          if (box.checked) chosen.set(key, target);
          else chosen.delete(key);
          render();
        });
        row.append(words, box);
        return row;
      }),
    );
  }
  for (const box of element('location-targets').querySelectorAll('input'))
    box.disabled = busy || (!box.checked && chosen.size >= MAX_TARGETS);
}

export function renderLocation() {
  const model = current();
  const { connection } = model.adapter;
  const device = lastDeviceId();
  const locations = currentLocations();
  const sharing = locations.sharing(device);
  const ready = connection.sync.state === 'ready';
  const names = sharing ? joinNames(sharing.targets.map(targetName)) : '';
  text('row-location', sharing ? `On, with ${names}` : 'Off');
  const reminder = element('map-sharing');
  reminder.hidden = !sharing;
  text('map-sharing', sharing ? `Sharing your location with ${names}` : '');
  if (!isShowing('location')) return;

  const setUp = currentPrivate().identity(device) === 'ready';
  const unavailable = !recovery.writable
    ? 'Another tab is using your radio. Share your location from there.'
    : !device
      ? 'Connect a radio to share your location.'
      : !encryption?.unlocked
        ? 'Unlock the app to share your location.'
        : undefined;
  element('location-unavailable').hidden = !unavailable;
  text('location-unavailable', unavailable ?? '');
  setNotice('location-error', error || undefined, 'bad');

  const announcing = ready && announcesPosition(model);
  element('location-open').hidden = !!unavailable || !announcing;
  text('location-open-text', sharing ? LOCATION_STILL_OPEN : LOCATION_OPEN_WARNING);
  element('location-open-stop').hidden = !sharing;
  element<HTMLButtonElement>('location-open-stop').disabled = busy;

  element('location-active').hidden = !!unavailable || !sharing;
  if (sharing) {
    text('location-active-title', `Sharing with ${names}`);
    const precision = PRECISION_CHOICES.find(row => row.value === sharing.precision)!.label;
    text(
      'location-active-detail',
      `${precision} · ${sharing.until ? `until ${messageTime(sharing.until)}` : 'until you stop it'}`,
    );
    const last = locations.lastSentAt(device);
    text(
      'location-active-status',
      [
        !ready
          ? 'Paused. Connect your radio to go on.'
          : locationProblem() || locations.problem || (last ? '' : 'Sending the first update.'),
        last ? `Last sent ${formatAgo(last, Date.now())}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  element('location-form').hidden = !!unavailable || !!sharing;
  const options = choices();
  element('location-nobody').hidden = options.length > 0;
  text(
    'location-nobody',
    setUp ? NOBODY_YET : `${NOBODY_YET} Private messages also need setting up on this radio.`,
  );
  renderTargets(options);
  element<HTMLButtonElement>('location-start').disabled = busy || !ready || !chosen.size;
  const stopping = locations.stopping(device);
  element('location-stopping').hidden = !stopping.length;
  text(
    'location-stopping',
    `Stopped. ${joinNames(stopping.map(targetName))} will be told once your radio can send.`,
  );
}

/** Runs one of the page's buttons, and says here what went wrong. */
async function act(action: () => void | Promise<void>) {
  busy = true;
  error = '';
  render();
  try {
    await action();
  } catch (problem) {
    error = problem instanceof Error ? problem.message : String(problem);
  }
  busy = false;
  render();
}

export function initLocation() {
  text('location-intro', LOCATION_INTRO);
  text('location-limits', LOCATION_LIMITS);
  text('location-no-pin', NO_PIN_HINT);
  const precision = element<HTMLSelectElement>('location-precision'),
    time = element<HTMLSelectElement>('location-time');
  for (const row of PRECISION_CHOICES) precision.add(new Option(row.label, String(row.value)));
  for (const row of TIME_CHOICES) time.add(new Option(row.label, String(row.value)));
  element('map-sharing').addEventListener('click', () => {
    openPage('location');
    render();
  });
  onPageChange((left, entered) => {
    if (left === 'location') error = '';
    if (entered !== 'location') return;
    // Who is chosen again each time, so nobody is shared with out of habit.
    chosen.clear();
    targetSignature = '';
  });
  element('location-start').addEventListener(
    'click',
    () =>
      void act(async () => {
        const model = current();
        currentLocations().start(lastDeviceId()!, {
          targets: [...chosen.values()],
          precision: Number(precision.value) as Precision,
          minutes: Number(time.value),
        });
        chosen.clear();
        targetSignature = '';
        if (announcesPosition(model)) await stopAnnouncing(model);
      }),
  );
  element('location-stop').addEventListener(
    'click',
    () => void act(() => currentLocations().stop(lastDeviceId()!)),
  );
  element('location-open-stop').addEventListener(
    'click',
    () => void act(() => stopAnnouncing(current())),
  );
}
