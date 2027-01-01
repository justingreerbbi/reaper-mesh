// The Field test page: repeats link tests against one node while this computer moves, and shows
// where they were answered. The results are not messages and never appear in Comms.
import {
  FieldTest,
  fieldTestCsv,
  summarizeFieldTest,
  type FieldPosition,
  type FieldTestPoint,
} from '../../packages/agent-core/field-test.ts';
import { workingRadio } from '../../packages/agent-core/repeater.ts';
import type { Signal } from '../../packages/protocol/link-test.ts';
import { current, nodeCache, placeStorage, preferences, recovery, render } from './app-state.ts';
import { onLocalAppStop } from './access-ui.ts';
import { canonicalNode, distinctLabel, nodeLabel } from './conversations.ts';
import { element, text } from './dom.ts';
import { FieldTestStore, withTarget } from './field-test-store.ts';
import { formatDistance, formatDuration, formatTime } from './geo.ts';
import { keepAwake } from './keep-awake.ts';
import { knownNodes } from './location-share.ts';
import { currentPlace, locationProblem, wantLocation } from './location.ts';
import { fieldMap } from './map-ui.ts';
import { lastDeviceId } from './messages-ui.ts';
import { isShowing, setView } from './nav.ts';
import { isRepeater, knownRepeaters } from './repeater-ui.ts';
import { renderTestOnce, testingOnce } from './test-once-ui.ts';
import { confirmSheet, downloadBlob, setNotice } from './ui.ts';

const test = new FieldTest();
const store = new FieldTestStore(placeStorage, () => recovery.writable);
let stopped = false;
/** Which source the running test uses, so a test never moves on to another device by itself. */
let device: string | undefined;

const RECENT = 12;
const WAITING: Record<string, string> = {
  link: 'Waiting for the connection to your radio. The test carries on when it is back.',
  firmware: 'This radio needs firmware 0.13.0 or later to run a field test.',
  'mesh-mode': 'The radio is not in Mesh mode, so it cannot send tests.',
  blocked: 'The radio cannot send right now. Check its region, mode and radio network.',
  busy: 'The radio is busy with another test.',
  'too-soon': 'Waiting for the radio to allow another test.',
  'invalid-destination': 'Your radio cannot test this one.',
};
const RESULTS: Record<FieldTestPoint['result'], string> = {
  answered: 'Answered',
  lost: 'No answer',
  failed: 'Not sent',
  unknown: 'Unknown',
};
const percent = (rate: number | undefined) =>
  rate === undefined ? '—' : `${Math.round(rate * 100)}%`;
const signal = (value: Signal | undefined) =>
  value ? `${value.rssi} dBm, ${value.snr.toFixed(1)} dB` : '—';

function placeOf(node: string): FieldPosition | undefined {
  const row = knownNodes().find(item => canonicalNode(item.node) === canonicalNode(node));
  // One rounded on purpose would measure the wrong distance.
  return row?.shared?.precision ? undefined : row?.position;
}

function finish() {
  test.stop();
  wantLocation('field-test', false);
  keepAwake('field-test', false);
  store.save(test.run, Date.now(), true);
}

/** Runs on every pass, whichever tab is showing, and while the app is locked. */
export function tickFieldTest() {
  if (stopped) return;
  const { connection } = current().adapter;
  if (test.running) {
    if (connection.device && device && connection.device !== device) finish();
    else {
      const fix = currentPlace();
      try {
        test.tick(
          connection,
          Math.floor(performance.now()),
          Date.now(),
          fix && {
            latitude: fix.lngLat[1],
            longitude: fix.lngLat[0],
            ...(fix.accuracy === null ? {} : { accuracy: fix.accuracy }),
          },
        );
      } catch {
        // The link went between the checks and the send. The next pass sees it.
      }
      const place = test.run && !test.run.target ? placeOf(test.run.node) : undefined;
      if (place) test.run = withTarget(test.run!, place);
    }
  }
  store.save(test.run, Date.now());
}

let targetSignature = '';
function renderTargets() {
  const select = element<HTMLSelectElement>('field-test-target');
  const self = canonicalNode(lastDeviceId() ?? '');
  const heard = nodeCache.nodes.filter(node => canonicalNode(node.node) !== self);
  const unheard = knownRepeaters().filter(row =>
    [self, ...heard.map(node => canonicalNode(node.node))].every(
      id => id !== canonicalNode(row.node),
    ),
  );
  const nodes = [...heard, ...unheard];
  const rows = nodes.map(node => [node.node, distinctLabel(node.name, node.node, nodes)]);
  const run = test.run;
  if (test.running && run && !rows.some(([id]) => id === run.node)) rows.push([run.node, run.name]);
  const repeaters = rows.filter(([id]) => isRepeater(id)),
    people = rows.filter(row => !repeaters.includes(row));
  const signature = JSON.stringify([people, repeaters]);
  if (signature !== targetSignature) {
    targetSignature = signature;
    const chosen = select.value || run?.node || '';
    select.replaceChildren(
      ...(
        [
          ['People', people],
          ['Repeaters', repeaters],
        ] as const
      ).flatMap(([label, group]) => {
        if (!group.length) return [];
        const list = document.createElement('optgroup');
        list.label = label;
        list.append(...group.map(([id, name]) => new Option(name, id)));
        return [list];
      }),
    );
    if (rows.some(([id]) => id === chosen)) select.value = chosen;
  }
  if (test.running && run) select.value = run.node;
  select.disabled = test.running || testingOnce() || !rows.length;
  return rows.length;
}

/** Why a test cannot start now, in words, or undefined. */
function problem(targets: number) {
  const { connection } = current().adapter;
  if (connection.sync.state !== 'ready') return 'Connect a radio to run a field test.';
  if (!connection.supportsLinkTests) return WAITING.firmware;
  if (connection.writeBlockReason) return connection.writeBlockReason;
  if (workingRadio(connection.sync.config)?.mode !== 'mesh') return WAITING['mesh-mode'];
  return targets
    ? undefined
    : 'No other radio heard yet. Press Discover on the Nodes tab with both radios near each other.';
}

let listSignature: unknown;
function renderRecent(points: readonly FieldTestPoint[]) {
  const signature = points.at(-1) ?? 'none';
  if (signature === listSignature) return;
  listSignature = signature;
  element('field-test-recent').replaceChildren(
    ...points
      .slice(-RECENT)
      .reverse()
      .map(point => {
        const row = document.createElement('li');
        row.className = 'field-test-row';
        const dot = document.createElement('span');
        dot.className = 'status-dot';
        dot.dataset.tone =
          point.result === 'answered' ? 'good' : point.result === 'lost' ? 'bad' : 'muted';
        const title = document.createElement('span');
        title.textContent = `${RESULTS[point.result]}${
          point.distance === undefined
            ? ''
            : ` at ${formatDistance(point.distance, preferences.units)}`
        }`;
        const detail = document.createElement('small');
        detail.className = 'muted';
        detail.textContent = [
          formatTime(point.at),
          point.heard && `They heard ${signal(point.heard)}`,
          point.reply && `You heard ${signal(point.reply)}`,
        ]
          .filter(Boolean)
          .join(' · ');
        row.append(dot, title, detail);
        return row;
      }),
  );
}

export function renderFieldTest() {
  const run = test.run;
  fieldMap.setTests(
    element<HTMLInputElement>('map-show-tests').checked ? run : undefined,
    point =>
      `${RESULTS[point.result]}${
        point.distance === undefined ? '' : `, ${formatDistance(point.distance, preferences.units)}`
      }${point.heard ? `, they heard ${signal(point.heard)}` : ''}`,
  );
  element('map-tests-row').hidden = !run?.points.length;
  const summary = summarizeFieldTest(run?.points ?? []);
  text(
    'row-field-test',
    test.running
      ? `Running · ${percent(summary.rate)} answered`
      : 'Check a repeater, or see how far you reach',
  );
  if (!isShowing('field-test')) return;

  const blocked = problem(renderTargets());
  renderTestOnce(test.running);
  const start = element<HTMLButtonElement>('field-test-start');
  start.hidden = test.running;
  start.disabled = !!blocked || testingOnce();
  element('field-test-stop').hidden = !test.running;
  setNotice('field-test-problem', test.running ? undefined : blocked, 'warn');

  const preset = current().adapter.connection.sync.config?.radio?.preset;
  text(
    'field-test-state',
    test.running
      ? test.waitingFor
        ? (WAITING[test.waitingFor] ?? 'Waiting to send the next test.')
        : `Testing ${run!.name} on ${preset === 'US915_LAB1' ? 'Fast' : 'Long range'}. Keep this page open while you move.`
      : run
        ? `${run.name}, started ${formatTime(run.startedAt)}.`
        : 'No results yet.',
  );
  setNotice(
    'field-test-location',
    test.running
      ? !currentPlace()
        ? locationProblem() || 'No location yet, so tests have no place on the map.'
        : !run!.target
          ? `${run!.name} has not reported a position, so distances are not known. Give it a fixed position in its settings.`
          : undefined
      : undefined,
    'warn',
  );
  setNotice(
    'field-test-slow',
    test.running && test.slowMs
      ? `Tests are about ${Math.round(test.slowMs / 1000)} seconds apart, because a radio has used up its airtime. If Boost is on for either radio, turn it off.`
      : undefined,
    'warn',
  );
  setNotice(
    'field-test-unsaved',
    store.unsaved
      ? 'The newest results are not saved in this browser. Save the CSV before you close this page.'
      : undefined,
    'warn',
  );

  const points = run?.points ?? [];
  element('field-test-results').hidden = !run;
  text('field-test-rate', percent(summary.rate));
  text('field-test-count', `${summary.answered} of ${summary.answered + summary.lost} answered`);
  text('field-test-recent-rate', percent(summary.recentRate));
  text(
    'field-test-farthest',
    summary.farthest === undefined ? '—' : formatDistance(summary.farthest, preferences.units),
  );
  const last = points.at(-1);
  text(
    'field-test-unmeasured',
    [
      run && last ? formatDuration(last.at - run.startedAt) : '',
      summary.unmeasured ? `${summary.unmeasured} not counted, because they were not sent` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  );
  renderRecent(points);
  for (const id of ['field-test-map', 'field-test-save'])
    element<HTMLButtonElement>(id).disabled = !points.length;
  element('field-test-clear').hidden = test.running || !run;
}

async function start() {
  const { connection } = current().adapter;
  const node = element<HTMLSelectElement>('field-test-target').value;
  if (test.running || !node) return;
  if (
    test.run?.points.length &&
    !(await confirmSheet({
      title: 'Start a new field test?',
      body: `This replaces the last one (${test.run.points.length} results). Save its CSV first if you need it.`,
      confirm: 'Start new',
      danger: true,
    }))
  )
    return;
  if (stopped || test.running) return;
  const row = [...nodeCache.nodes, ...knownRepeaters()].find(item => item.node === node);
  device = connection.device;
  test.start(node, nodeLabel(row?.name ?? '', node), Date.now(), placeOf(node), isRepeater(node));
  wantLocation('field-test', true);
  keepAwake('field-test', true);
  render();
}

async function clear() {
  if (
    !(await confirmSheet({
      title: 'Clear these results?',
      body: "They're removed from this browser and the map.",
      confirm: 'Clear',
      danger: true,
    })) ||
    stopped ||
    test.running
  )
    return;
  test.run = undefined;
  store.save(undefined, Date.now(), true);
  render();
}

function save() {
  const { run } = test;
  if (!run) return;
  const when = new Date(run.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-');
  downloadBlob(
    `reaper-field-test-${when}.csv`,
    new Blob([fieldTestCsv(run)], { type: 'text/csv' }),
  );
}

export function initFieldTest() {
  test.run = store.load();
  placeStorage.onOpen(() => {
    test.run ??= store.load();
  });
  element('field-test-start').addEventListener('click', () => void start());
  element('field-test-stop').addEventListener('click', () => {
    finish();
    render();
  });
  element('field-test-clear').addEventListener('click', () => void clear());
  element('field-test-save').addEventListener('click', save);
  element('field-test-map').addEventListener('click', () => {
    element<HTMLInputElement>('map-show-tests').checked = true;
    setView('map');
    render();
    fieldMap.fitTests();
  });
  element('map-show-tests').addEventListener('change', render);
  window.addEventListener('pagehide', () => {
    if (!stopped) store.save(test.run, Date.now(), true);
  });
  onLocalAppStop(() => {
    // A local wipe may be next, so nothing is written from here on.
    stopped = true;
    test.stop();
    keepAwake('field-test', false);
  });
}
