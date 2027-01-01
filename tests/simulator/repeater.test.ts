// Repeater mode (D90): the switch, the check from a distance, and what the app says about both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FieldTest } from '../../packages/agent-core/field-test.ts';
import { RepeaterCheck, workingRadio } from '../../packages/agent-core/repeater.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { readHealth } from '../../packages/protocol/link-test.ts';
import { DEFAULT_CHANNEL_IDS, DEFAULT_CHANNELS } from '../../packages/protocol/radio-config.ts';
import { readRepeater, repeaterFields } from '../../packages/protocol/screen-config.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';
import { guideCard } from '../../agents/web/getting-started.ts';
import {
  REPEATERS_KEY,
  batteryNote,
  batteryText,
  checkResult,
  forgetRepeater,
  readRepeaters,
  rememberRepeater,
  repeaterNetworks,
  runningFor,
} from '../../agents/web/repeater.ts';
import {
  configFrom,
  draftFrom,
  needsSetup,
  nextSetupStep,
  settingsSummary,
  writableConfig,
} from '../../agents/web/settings-draft.ts';

const radio = {
  mode: 'off',
  level: 'low',
  boost: true,
  relay: false,
  channels: DEFAULT_CHANNELS,
  channelIds: DEFAULT_CHANNEL_IDS,
  preset: 'US915_LONG1',
} as const;
const ALPHA = 'node-00000000bb01e7f2',
  RIDGE = 'node-00000000bb03c05d';

async function connected(run: (board: FieldDevice, adapter: SerialAdapter) => Promise<void>) {
  const board = new FieldDevice({ pace: 0, scenario: false }),
    adapter = new SerialAdapter();
  await adapter.connect(board.createPort(), 'link-A');
  try {
    await until(() => adapter.connection.sync.state === 'ready');
    await run(board, adapter);
  } finally {
    await adapter.disconnect();
  }
}
async function until(done: () => boolean) {
  const end = Date.now() + 20000;
  while (!done()) {
    assert.ok(Date.now() < end, 'timed out');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
const now = () => Math.floor(performance.now());

test('the switch is saved, read back, and leaves the stored radio settings alone', () =>
  connected(async (board, { connection }) => {
    assert.equal(connection.supportsRepeater, true);
    assert.equal(connection.sync.config?.repeater, false);
    connection.configure({ ...writableConfig(connection), repeater: true }, now());
    await until(() => connection.sync.config?.repeater === true);
    assert.equal(connection.sync.config?.radio?.level, 'medium');
    assert.equal(workingRadio(connection.sync.config)?.level, 'high');
    await until(() => connection.radioInfo?.reason === 'repeater');
    assert.equal(readHealth(connection.radioInfo!)?.batteryPercent, 91);
    // Saving something else keeps it, and only the US region can have it.
    const draft = draftFrom(connection.sync.config!, false),
      supports = { boost: false, led: true, presets: true };
    assert.equal(configFrom(draft, writableConfig(connection), supports).repeater, true);
    assert.equal(
      configFrom({ ...draft, region: 'EU' }, writableConfig(connection), supports).repeater,
      false,
    );
    assert.throws(
      () => connection.configure({ region: 'EU', label: '', repeater: true }, now()),
      /repeater/,
    );
    assert.equal(board.config.repeater, 1);
  }));

test('a bad repeater field is refused, and leaving it out changes nothing', () => {
  assert.deepEqual(repeaterFields(undefined), {});
  assert.deepEqual(repeaterFields(true), { repeater: 1 });
  assert.equal(readRepeater({}), undefined);
  assert.throws(() => readRepeater({ repeater: 2 }), /repeater/);
});

test('a check brings back how a repeater is doing, and says when a radio is not one', () =>
  connected(async (_, { connection }) => {
    const check = new RepeaterCheck();
    const ask = async (node: string) => {
      check.start(node, now());
      await until(() => check.tick(connection, now()));
      return check.last!;
    };
    const answer = await ask(RIDGE);
    assert.equal(answer.state, 'answered');
    assert.equal(answer.health?.forwarded, 4182);
    assert.match(checkResult(answer).text, /^Working/);
    const plain = await ask(ALPHA);
    assert.equal(plain.state, 'plain');
    assert.match(checkResult(plain).text, /isn't set as a repeater/);
    assert.deepEqual(
      [checkResult(plain, false).tone, checkResult(plain, false).text],
      ['good', 'It answered.'],
    );
    assert.equal((await ask('node-00000000000000ff')).state, 'failed');
  }));

test('a repeater says it is one when it is found, and a test of a person asks for nothing more', () =>
  connected(async (_, { connection }) => {
    await until(() => connection.discovery.nodes.length === 3);
    assert.deepEqual(
      connection.discovery.nodes.filter(node => node.repeater).map(node => node.node),
      [RIDGE],
    );
    const check = new RepeaterCheck();
    check.start(ALPHA, now(), false);
    await until(() => check.tick(connection, now()));
    assert.equal(check.last?.state, 'plain');
    assert.ok(check.last?.reply);
  }));

test('a low battery shows from its voltage when there is no percentage', () => {
  const at = (batteryMv: number) => ({ uptime: 0, forwarded: 0, batteryMv });
  const tone = (batteryMv: number) =>
    checkResult({ node: 'a', state: 'answered', health: at(batteryMv) }).tone;
  assert.equal(tone(4100), 'good');
  assert.equal(tone(3500), 'warn');
  assert.match(batteryNote(at(4100)), /can't tell whether it is charging/);
  assert.equal(batteryNote({ uptime: 0, forwarded: 0, batteryPercent: 80, batteryMv: 4000 }), '');
});

test('a check tries three times before it says there was no answer', () => {
  let clock = 0;
  const outcomes: { state: string; reason?: string; waitMs?: number }[] = [
    { state: 'rejected', reason: 'too-soon' },
    { state: 'lost' },
    { state: 'lost' },
    { state: 'lost' },
  ];
  const sent: boolean[] = [];
  const connection = {
    sync: { state: 'ready' },
    supportsRepeater: true,
    writeBlockReason: undefined,
    linkTests: { active: false, last: undefined as unknown, waitMs: () => 0 },
    startLinkTest(_: string, _now: number, detail?: boolean) {
      sent.push(!!detail);
      const id = String(sent.length);
      this.linkTests.last = { id, ...outcomes[sent.length - 1] };
      return id;
    },
  };
  const check = new RepeaterCheck();
  check.start(RIDGE, clock);
  while (!check.tick(connection as never, clock)) clock += 100;
  assert.deepEqual(sent, [true, true, true, true]);
  assert.equal(check.last?.state, 'silent');
  assert.match(checkResult(check.last!).text, /can't go through another radio/);
  // The link going away ends it at once.
  check.start(RIDGE, clock);
  connection.sync.state = 'disconnected';
  assert.equal(check.tick(connection as never, clock), true);
  assert.equal(check.last?.reason, 'link');
});

test('a field test asks a known repeater the way it can answer after a restart', () => {
  const asked: unknown[] = [];
  const connection = {
    sync: { state: 'ready', config: { region: 'US', label: '', radio, repeater: true } },
    supportsLinkTests: true,
    writeBlockReason: undefined,
    linkTests: { active: false, last: undefined, waitMs: () => 0 },
    startLinkTest: (...args: unknown[]) => (asked.push(args[2]), 'a:1'),
  };
  const field = new FieldTest();
  field.start(RIDGE, 'Ridge', 0, undefined, true);
  field.tick(connection as never, 0, 0);
  // Its own radio is stored as off, but as a repeater it works in Mesh.
  assert.deepEqual(asked, [true]);
});

test('setup asks nothing of a repeater that it has settled itself', () => {
  const config = { region: 'US', label: 'Tower', radio, repeater: true };
  assert.equal(needsSetup(config, { chosen: true, name: 'Open' }), false);
  assert.equal(nextSetupStep(config, { chosen: true, name: 'Open' }), undefined);
  assert.equal(needsSetup(config, { chosen: false, name: '' }), true);
  assert.equal(settingsSummary(config), 'US · Repeater · Long range');
  const options = { networkUnset: false, bluetooth: false };
  assert.equal(guideCard({ stage: 'active' }, config, options), undefined);
});

test('the network choices start with the likeliest', () => {
  const values = (...args: Parameters<typeof repeaterNetworks>) =>
    repeaterNetworks(...args).map(row => row.value);
  assert.deepEqual(values(undefined, undefined, false), []);
  assert.deepEqual(values(0, undefined, false), ['everyone']);
  assert.deepEqual(values(0, 'Hikers', false), ['team', 'everyone']);
  assert.deepEqual(values(1, 'Hikers', false), ['everyone', 'team']);
  assert.deepEqual(values(2, 'Hikers', true), ['team', 'everyone']);
  assert.deepEqual(values(2, 'Hikers', false), ['keep', 'team', 'everyone']);
});

test('a repeater is remembered with its last check, and damage is left out', () => {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  const health = { uptime: 60, forwarded: 2, batteryPercent: 80 };
  rememberRepeater(store, { node: 'a', name: 'Ridge', team: true });
  rememberRepeater(store, { node: 'b', name: 'Tower', at: 5, health });
  rememberRepeater(store, { node: 'a', name: '', team: false });
  assert.deepEqual(readRepeaters(store), [
    { node: 'a', name: 'Ridge' },
    { node: 'b', name: 'Tower', at: 5, health },
  ]);
  forgetRepeater(store, 'a');
  assert.deepEqual(
    readRepeaters(store).map(row => row.node),
    ['b'],
  );
  values.set(REPEATERS_KEY, '[{"node":"c","name":"X","at":1,"health":{"uptime":"x"}},{"node":3}]');
  assert.deepEqual(readRepeaters(store), [{ node: 'c', name: 'X' }]);
  values.set(REPEATERS_KEY, '{');
  assert.deepEqual(readRepeaters(store), []);
});

test('battery and running time read plainly', () => {
  assert.equal(runningFor(30), 'Under a minute');
  assert.equal(runningFor(3900), '1 h 5 min');
  assert.equal(runningFor(12 * 86400), '12 days');
  assert.equal(batteryText({ uptime: 0, forwarded: 0 }), 'Not reported');
  assert.equal(batteryText({ uptime: 0, forwarded: 0, batteryMv: 3940 }), '3.94 V');
  const low = { uptime: 0, forwarded: 1, batteryPercent: 12, batteryMv: 3500 };
  assert.equal(batteryText(low), '12% (3.50 V)');
  const result = checkResult({ node: 'a', state: 'answered', health: low });
  assert.equal(result.tone, 'warn');
  assert.match(result.text, /battery is low/);
});
