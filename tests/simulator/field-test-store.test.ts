// The portal's saved field test, and a whole test run against the simulated board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_TEST_KEY,
  FieldTestStore,
  readRun,
  withTarget,
} from '../../agents/web/field-test-store.ts';
import { FieldTest, type FieldTestRun } from '../../packages/agent-core/field-test.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';

const RUN: FieldTestRun = {
  node: 'node-0000000000000002',
  name: 'Base',
  startedAt: 1000,
  points: [
    { at: 2000, result: 'answered', position: { latitude: 39.74, longitude: -105 } },
    { at: 3000, result: 'lost' },
  ],
};
function memory() {
  const values = new Map<string, string>();
  return {
    values,
    writes: 0,
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      this.writes++;
      values.set(key, value);
    },
    removeItem: (key: string) => void values.delete(key),
  };
}

test('a field test survives a reload, and is written at most every ten seconds', () => {
  const store = memory(),
    saved = new FieldTestStore(store);
  saved.save(RUN, 0);
  saved.save({ ...RUN, points: [] }, 5000);
  assert.equal(store.writes, 1);
  assert.deepEqual(new FieldTestStore(store).load(), RUN);
  saved.save({ ...RUN, name: 'Hill' }, 5001, true);
  assert.equal(new FieldTestStore(store).load()!.name, 'Hill');
  saved.save(undefined, 5002, true);
  assert.equal(store.values.has(FIELD_TEST_KEY), false);
});

test('results that cannot be saved are reported, and damaged ones are left out', () => {
  const full = new FieldTestStore({
    ...memory(),
    setItem() {
      throw new Error('quota');
    },
  });
  full.save(RUN, 0);
  assert.equal(full.unsaved, true);
  const store = memory(),
    reader = new FieldTestStore(store, () => false);
  reader.save(RUN, 0);
  assert.equal(reader.unsaved && store.writes === 0, true);

  for (const bad of [null, '{', '[]', '{"node":1}', JSON.stringify({ ...RUN, points: 3 })])
    assert.equal(readRun(bad), undefined);
  const damaged = { ...RUN, points: [...RUN.points, null, { at: 1, result: 'odd' }] };
  assert.equal(readRun(JSON.stringify(damaged))!.points.length, 2);
});

test('distances are worked out when the other board reports its place later', () => {
  const run = withTarget(RUN, { latitude: 39.75, longitude: -105 });
  assert.equal(Math.round(run.points[0].distance!), 1112);
  assert.equal(run.points[1].distance, undefined);
});

test('a field test against the simulated board records answers and losses', async () => {
  const device = new FieldDevice({ pace: 0, scenario: false }),
    adapter = new SerialAdapter(),
    { connection } = adapter,
    field = new FieldTest();
  await adapter.connect(device.createPort(), 'link-A');
  try {
    const until = Date.now() + 25000;
    while (connection.sync.state !== 'ready' && Date.now() < until)
      await new Promise(resolve => setTimeout(resolve, 10));
    field.start(device.nodes[0].node, 'Alpha 1', Date.now(), { latitude: 39.75, longitude: -105 });
    while (field.run!.points.length < 8 && Date.now() < until) {
      field.tick(connection, Math.floor(performance.now()), Date.now(), {
        latitude: 39.74,
        longitude: -105,
      });
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const { points } = field.run!;
    assert.deepEqual(
      points.map(point => point.result),
      [...new Array(7).fill('answered'), 'lost'],
    );
    assert.equal(points[0].preset, 'US915_LONG1');
    assert.ok(points[0].heard!.rssi < 0 && Math.round(points[0].distance!) === 1112);
    // Tests are not messages.
    assert.equal(connection.messaging.history.length + connection.inbox.history.length, 0);
  } finally {
    await adapter.disconnect();
  }
});
