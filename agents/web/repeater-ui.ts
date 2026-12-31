// The Repeater page: turning the connected radio into a repeater, how it is doing, and asking one
// from a distance (D90).
import { RepeaterCheck, workingRadio } from '../../packages/agent-core/repeater.ts';
import { readHealth } from '../../packages/protocol/link-test.ts';
import { current, mode, nodeCache, openLink, recovery, render } from './app-state.ts';
import { saveConfig, settledMessage } from './config-save.ts';
import { canonicalNode, distinctLabel, nodeLabel } from './conversations.ts';
import { element, text } from './dom.ts';
import { formatAgo } from './geo.ts';
import { lastDeviceId } from './messages-ui.ts';
import { isShowing, onPageChange } from './nav.ts';
import { networkChoice, repeaterNetwork, useRepeaterNetwork } from './network-ui.ts';
import {
  NETWORK_NOTES,
  REPEATER_CHECK_HELP,
  REPEATER_FIRMWARE,
  REPEATER_GIVES_UP,
  REPEATER_INTRO,
  REPEATER_REGION,
  REPEATER_WORKING,
  checkResult,
  forgetRepeater,
  healthFacts,
  readRepeaters,
  rememberRepeater,
  repeaterNetworks,
  type KnownRepeater,
  type RepeaterNetwork,
} from './repeater.ts';
import { PRESET_LABELS, writableConfig } from './settings-draft.ts';
import { confirmSheet, setNotice } from './ui.ts';

const check = new RepeaterCheck();
let working = false;
/** The name as typed, until it is saved. Undefined shows the radio's own. */
let typed: string | undefined;

/** The demo's repeaters are made up, so they are never saved. */
const demoStore = (() => {
  let value: string | null = null;
  return { getItem: () => value, setItem: (_: string, next: string) => void (value = next) };
})();
const store = () => (mode.value === 'demo' ? demoStore : localStorage);
export const knownRepeaters = () => readRepeaters(store());
export const isRepeater = (node: string) =>
  knownRepeaters().some(row => canonicalNode(row.node) === canonicalNode(node));
function remember(repeater: KnownRepeater) {
  if (mode.value !== 'demo' && !recovery.writable) return;
  try {
    rememberRepeater(store(), repeater);
  } catch {
    // Only a convenience: it can be checked again.
  }
}

/** The connected radio, when it is a repeater. */
const own = () => {
  const { sync, device } = current().adapter.connection;
  return sync.state === 'ready' && sync.config?.repeater ? device : undefined;
};

/** Runs on every pass, whichever tab is showing. */
export function tickRepeater() {
  const { connection } = current().adapter;
  const { sync, device } = connection;
  if (sync.state === 'ready' && device && sync.config?.repeater !== undefined) {
    if (sync.config.repeater) {
      // Its network is reported a moment after its settings.
      if (connection.network || !connection.supportsNetwork)
        remember({
          node: device,
          name: sync.config.label,
          team: connection.network?.networkMode === 2,
        });
    } else if (isRepeater(device) && (mode.value === 'demo' || recovery.writable))
      forgetRepeater(store(), device);
  }
  if (!check.asking) return;
  try {
    if (check.tick(connection, Math.floor(performance.now()))) {
      const { node, state, health } = check.last!;
      if (state === 'answered')
        remember({ node, name: nameOf(node), team: false, at: Date.now(), health: health! });
      // It was turned back into an ordinary radio somewhere else.
      if (state === 'plain' && isRepeater(node)) forgetRepeater(store(), node);
    }
  } catch {
    // The link went between the checks and the send. The next pass sees it.
  }
}

const nameOf = (node: string) =>
  nodeCache.nodes.find(row => canonicalNode(row.node) === canonicalNode(node))?.name ??
  knownRepeaters().find(row => row.node === node)?.name ??
  '';

const signatures = new Map<string, string>();
function facts(id: string, rows: [string, string][]) {
  const signature = JSON.stringify(rows);
  if (signatures.get(id) === signature) return;
  signatures.set(id, signature);
  element(id).hidden = !rows.length;
  element(id).replaceChildren(
    ...rows.flatMap(([label, value]) => {
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.textContent = value;
      return [term, detail];
    }),
  );
}

/** Puts these choices in a select, keeping what was chosen if it is still there. */
function options(id: string, rows: readonly { value: string; label: string }[]) {
  const signature = JSON.stringify(rows);
  if (signatures.get(id) === signature) return;
  signatures.set(id, signature);
  const select = element<HTMLSelectElement>(id);
  const chosen = select.value;
  select.replaceChildren(...rows.map(row => new Option(row.label, row.value)));
  if (rows.some(row => row.value === chosen)) select.value = chosen;
}

function renderOwn() {
  const model = current();
  const { connection } = model.adapter;
  const { sync } = connection;
  const config = sync.state === 'ready' ? sync.config : undefined;
  const on = !!config?.repeater;
  const name = element<HTMLInputElement>('repeater-name');
  const maxBytes = connection.capabilities?.maxLabelBytes ?? 64;
  const bytes = new TextEncoder().encode(typed ?? config?.label ?? '').length;
  setNotice(
    'repeater-support',
    !config
      ? 'Connect the radio you want to use as a repeater.'
      : !connection.supportsRepeater
        ? REPEATER_FIRMWARE
        : (connection.writeBlockReason ??
          (!on && config.region !== 'US' && config.region !== 'UNSET'
            ? REPEATER_REGION.other
            : undefined)),
    'warn',
  );
  const usable = !!config && connection.supportsRepeater && !connection.writeBlockReason;
  element('repeater-setup').hidden = on;
  element('repeater-on').hidden = !on;
  const range = config?.radio && PRESET_LABELS[config.radio.preset];
  if (!on) {
    if (document.activeElement !== name) name.value = typed ?? config?.label ?? '';
    const { networkMode, teamName, onTeam } = repeaterNetwork();
    const choices = usable ? repeaterNetworks(networkMode, teamName, onTeam) : [];
    options('repeater-for', choices);
    element('repeater-for-field').hidden = choices.length < 2;
    const choice = element<HTMLSelectElement>('repeater-for').value as RepeaterNetwork;
    text('repeater-for-note', choices.length ? NETWORK_NOTES[choice] : '');
    text(
      'repeater-range',
      range
        ? `Range: ${range}. It only helps radios on the same range, so check that yours match.`
        : '',
    );
    element('repeater-range-change').hidden = !range;
    const settled =
      choice === 'keep' ||
      (choice === 'everyone' && networkMode === 1) ||
      (choice === 'team' && onTeam && networkChoice()?.name.endsWith(', relay'));
    element('repeater-button').hidden =
      !usable || settled || openLink.transport !== 'ble' || mode.value === 'demo';
    setNotice(
      'repeater-region',
      usable && config.region === 'UNSET' ? REPEATER_REGION.unset : undefined,
      'warn',
    );
    name.disabled = !usable || working;
    setNotice(
      'repeater-name-problem',
      bytes > maxBytes ? `That name is too long. The most is ${maxBytes} bytes.` : undefined,
      'warn',
    );
    const start = element<HTMLButtonElement>('repeater-start');
    start.disabled =
      !usable ||
      working ||
      model.pending ||
      !choices.length ||
      bytes > maxBytes ||
      (config.region !== 'US' && config.region !== 'UNSET');
    text('repeater-start', working ? 'Setting up…' : 'Use as a repeater');
    return;
  }
  const info = connection.radioInfo;
  const health = info && readHealth(info);
  const fault = info?.state === 'fault';
  const unset = info?.reason === 'network-not-chosen';
  element('repeater-dot').dataset.tone = fault ? 'bad' : unset ? 'warn' : info ? 'good' : 'muted';
  text('repeater-title', config.label || 'This repeater');
  text(
    'repeater-state',
    fault
      ? 'The radio inside is not working. It keeps trying to restart it.'
      : unset
        ? 'Not working yet: choose its network in Device, Radio network.'
        : info
          ? 'Working'
          : '',
  );
  facts('repeater-facts', [
    ...(health ? healthFacts(health) : []),
    [
      'Works for',
      connection.network?.networkMode === 1 ? 'Everyone nearby' : (networkChoice()?.name ?? '—'),
    ],
    ['Range', range ?? '—'],
  ]);
  const stop = element<HTMLButtonElement>('repeater-stop');
  stop.disabled = working || model.pending || !!connection.writeBlockReason;
}

function renderCheck() {
  const { connection } = current().adapter;
  const self = canonicalNode(lastDeviceId() ?? '');
  const known = knownRepeaters().filter(row => canonicalNode(row.node) !== self);
  const others = nodeCache.nodes.filter(
    row =>
      canonicalNode(row.node) !== self &&
      !known.some(item => canonicalNode(item.node) === canonicalNode(row.node)),
  );
  const rows = [
    ...known.map(row => ({ value: row.node, label: distinctLabel(row.name, row.node, known) })),
    ...others.map(row => ({
      value: row.node,
      label: nodeLabel(row.name, row.node),
    })),
  ];
  options('repeater-target', rows);
  const select = element<HTMLSelectElement>('repeater-target');
  if (check.asking) select.value = check.last!.node;
  select.disabled = check.asking || !rows.length;
  element('repeater-check-row').hidden = !rows.length;
  const row = known.find(item => item.node === select.value);
  const team = !!row?.team;
  setNotice(
    'repeater-check-problem',
    !rows.length
      ? 'No repeater yet. Set one up here, or press Discover on the Nodes tab near one.'
      : team
        ? "This one works for a team. It holds no key to answer with, so its screen is the place to see how it's doing."
        : connection.sync.state !== 'ready'
          ? 'Connect a radio to check a repeater.'
          : !connection.supportsRepeater
            ? "Update this radio's firmware to check a repeater."
            : (connection.writeBlockReason ??
              (workingRadio(connection.sync.config)?.mode === 'mesh'
                ? undefined
                : 'The radio is not in Mesh mode, so it cannot ask.')),
    'warn',
  );
  element<HTMLButtonElement>('repeater-check').disabled =
    check.asking || !element('repeater-check-problem').hidden;
  const answer = check.last?.node === select.value ? check.last : undefined;
  const result = answer && checkResult(answer);
  element('repeater-result').hidden = !result && !row?.health;
  element('repeater-result-dot').dataset.tone = result?.tone ?? 'muted';
  text(
    'repeater-result-text',
    result?.text ?? (row?.at ? `Last checked ${formatAgo(row.at)}.` : ''),
  );
  facts('repeater-result-facts', result?.facts ?? (row?.health ? healthFacts(row.health) : []));
}

export function renderRepeater() {
  const { connection } = current().adapter;
  text(
    'row-repeater',
    own()
      ? 'On. This radio passes messages on'
      : knownRepeaters().length
        ? 'Set one up, or check on one'
        : connection.sync.state === 'ready' && !connection.supportsRepeater
          ? 'Needs newer firmware'
          : 'Leave this radio somewhere to pass messages on',
  );
  if (!isShowing('repeater')) return;
  renderOwn();
  renderCheck();
}

async function act(action: () => Promise<void>) {
  if (working) return;
  working = true;
  setNotice('repeater-error', undefined);
  render();
  try {
    await action();
  } catch (error) {
    setNotice('repeater-error', error instanceof Error ? error.message : String(error), 'bad');
  } finally {
    working = false;
    render();
  }
}

async function saveSwitch(repeater: boolean, label?: string) {
  const model = current();
  const config = writableConfig(model.adapter.connection);
  const outcome = await saveConfig(model, {
    ...config,
    ...(label === undefined ? {} : { label }),
    region: repeater ? 'US' : config.region,
    repeater,
  });
  if (outcome !== 'committed') throw new Error(settledMessage[outcome]);
}

const start = () =>
  act(async () => {
    const label = element<HTMLInputElement>('repeater-name').value.trim();
    // The network first: it is the step a radio can refuse, and nothing has changed until then.
    await useRepeaterNetwork(element<HTMLSelectElement>('repeater-for').value as RepeaterNetwork);
    await saveSwitch(true, label);
    typed = undefined;
  });

const stop = () =>
  act(async () => {
    const relay = repeaterNetwork().networkMode === 2;
    const yes = await confirmSheet({
      title: 'Stop using this radio as a repeater?',
      body: relay
        ? 'Its earlier settings come back. It stays a relay for its team until you add it as a member in Radio network.'
        : 'Its earlier settings come back, and it sends and receives messages again.',
      confirm: 'Stop',
    });
    if (yes) await saveSwitch(false);
  });

export function initRepeater() {
  text('repeater-intro', REPEATER_INTRO);
  text('repeater-gives-up', REPEATER_GIVES_UP);
  text('repeater-working', REPEATER_WORKING);
  text('repeater-check-help', REPEATER_CHECK_HELP);
  onPageChange(left => {
    if (left === 'repeater' && !working) typed = undefined;
  });
  element('repeater-name').addEventListener('input', () => {
    typed = element<HTMLInputElement>('repeater-name').value;
    render();
  });
  element('repeater-form').addEventListener('submit', event => {
    event.preventDefault();
    void start();
  });
  for (const id of ['repeater-for', 'repeater-target'])
    element(id).addEventListener('change', render);
  element('repeater-stop').addEventListener('click', () => void stop());
  element('repeater-check').addEventListener('click', () => {
    const node = element<HTMLSelectElement>('repeater-target').value;
    if (node && !check.asking) check.start(node, Math.floor(performance.now()));
    render();
  });
}
