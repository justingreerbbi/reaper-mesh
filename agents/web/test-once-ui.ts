// "Test once" on the Test a connection page: one short test to a radio, and what a repeater says
// about itself (D90, D92). The field test below it on the page repeats the same kind of test.
import { RepeaterCheck, workingRadio } from '../../packages/agent-core/repeater.ts';
import { current, currentPrivate, mode, nodeCache, recovery, render } from './app-state.ts';
import { canonicalNode } from './conversations.ts';
import { element, text } from './dom.ts';
import { formatAgo } from './geo.ts';
import { lastDeviceId } from './messages-ui.ts';
import { isShowing, openPageFromNodes } from './nav.ts';
import { facts, forgetKnown, isRepeater, knownRepeaters, remember } from './repeater-ui.ts';
import {
  TEAM_REPEATER,
  TEST_FIRMWARE,
  TEST_HELP,
  batteryNote,
  checkResult,
  healthFacts,
} from './repeater.ts';
import { setNotice } from './ui.ts';

const check = new RepeaterCheck();
/** Whether the one being tested was listed as a repeater when the test began. */
let askedRepeater = false;
const same = (a: string, b: string) => canonicalNode(a) === canonicalNode(b);

export const testingOnce = () => check.asking;
const nameOf = (node: string) =>
  nodeCache.nodes.find(row => same(row.node, node))?.name ??
  knownRepeaters().find(row => same(row.node, node))?.name ??
  '';
/** Only someone this app has written with is surely a person. Anyone else is asked what it is. */
const isPerson = (node: string) =>
  !isRepeater(node) &&
  currentPrivate()
    .people(lastDeviceId())
    .some(row => same(row, node));

/** Runs on every pass, whichever tab is showing. */
export function tickTestOnce() {
  if (!check.asking) return;
  try {
    if (!check.tick(current().adapter.connection, Math.floor(performance.now()))) return;
    const { node, state, health } = check.last!;
    if (state === 'answered')
      remember({ node, name: nameOf(node), team: false, at: Date.now(), health: health! });
    // It was turned back into an ordinary radio somewhere else.
    if (state === 'plain' && check.detail && (mode.value === 'demo' || recovery.writable)) {
      nodeCache.notRepeater(node);
      forgetKnown(node);
    }
  } catch {
    // The link went between the checks and the send. The next pass sees it.
  }
}

/** Opens Test a connection for one card in Nodes. */
export function openTest(node: string) {
  openPageFromNodes('field-test');
  render();
  const select = element<HTMLSelectElement>('field-test-target');
  if (!select.disabled) select.value = node;
  render();
}

export function renderTestOnce(fieldTestRunning: boolean) {
  if (!isShowing('field-test')) return;
  const { connection } = current().adapter;
  const node = element<HTMLSelectElement>('field-test-target').value;
  const row = knownRepeaters().find(item => same(item.node, node));
  const person = !!node && isPerson(node);
  const problem =
    !node || fieldTestRunning
      ? undefined
      : row?.team
        ? TEAM_REPEATER
        : connection.sync.state !== 'ready'
          ? 'Connect a radio to test a connection.'
          : !(person ? connection.supportsLinkTests : connection.supportsRepeater)
            ? TEST_FIRMWARE
            : (connection.writeBlockReason ??
              (workingRadio(connection.sync.config)?.mode === 'mesh'
                ? undefined
                : 'The radio is not in Mesh mode, so it cannot send tests.'));
  setNotice('test-once-problem', problem, 'warn');
  const button = element<HTMLButtonElement>('test-once');
  button.disabled = check.asking || fieldTestRunning || !node || !!problem;
  text('test-once', check.asking ? 'Testing…' : 'Test once');
  const answer = check.last && node && same(check.last.node, node) ? check.last : undefined;
  const result = answer && checkResult(answer, askedRepeater);
  element('test-once-result').hidden = !result && !row?.health;
  element('test-once-dot').dataset.tone = result?.tone ?? 'muted';
  text('test-once-text', result?.text ?? (row?.at ? `Last checked ${formatAgo(row.at)}.` : ''));
  facts('test-once-facts', result?.facts ?? (row?.health ? healthFacts(row.health) : []));
  const shown = answer?.health ?? row?.health;
  text('test-once-battery', shown ? batteryNote(shown) : '');
}

export function initTestOnce() {
  text('test-once-help', TEST_HELP);
  element('field-test-target').addEventListener('change', render);
  element('test-once').addEventListener('click', () => {
    const node = element<HTMLSelectElement>('field-test-target').value;
    if (node && !check.asking) {
      askedRepeater = isRepeater(node);
      check.start(node, Math.floor(performance.now()), !isPerson(node));
    }
    render();
  });
}
