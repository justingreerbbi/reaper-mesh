import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Connection } from '../../packages/agent-core/connection.ts';
import {
  FieldTest,
  fieldTestCsv,
  summarizeFieldTest,
} from '../../packages/agent-core/field-test.ts';
import { FrameDecoder, encodeFrame } from '../../packages/protocol/framing.ts';
import { encodeMessage, decodeMessage, type Message } from '../../packages/protocol/messages.ts';
import { DEFAULT_CHANNEL_IDS, DEFAULT_CHANNELS } from '../../packages/protocol/radio-config.ts';
import { deviceCapabilities } from './capabilities.ts';

const PRESETS = 262144,
  LINK_TESTS = 524288,
  NODE = 'node-00000000a1b2c3d4';
type Status = Extract<Message, { type: 'linkTestStatus' }>;

function board(features = PRESETS | LINK_TESTS, preset = 'US915_LONG1') {
  const connection = new Connection('agent-A');
  let session = 0,
    link = '';
  const receive = (message: Message, now: number) =>
    connection.receive(session, encodeFrame(encodeMessage(message)), now);
  const open = (name: string, now: number) => {
    link = name;
    session = connection.open(link, now);
    receive(
      {
        type: 'welcome',
        link,
        boot: 'boot-A',
        device: 'device-A',
        minVersion: 1,
        maxVersion: 1,
        ...deviceCapabilities,
        features: 31 | 1024 | 2048 | features,
        radioSchema: 1,
        maxChannels: 8,
        channelIdVersion: 1,
      },
      now,
    );
    receive(
      {
        type: 'snapshot',
        link,
        boot: 'boot-A',
        request: connection.sync.snapshotRequest,
        sequence: 0,
        revision: 0,
        region: 'US',
        label: 'node',
        radioMode: 'mesh',
        txLevel: 2,
        txBoost: 0,
        relay: 0,
        channels: DEFAULT_CHANNELS,
        channelIds: DEFAULT_CHANNEL_IDS,
        preset,
      },
      now,
    );
    connection.drain();
  };
  const drain = () => {
    const values: Message[] = [];
    const decoder = new FrameDecoder();
    for (const frame of connection.drain())
      decoder.feed(frame, payload => values.push(decodeMessage(payload)));
    return values.filter(value => value.type === 'linkTest');
  };
  const status = (value: Partial<Status>, now: number) =>
    receive(
      {
        type: 'linkTestStatus',
        link,
        boot: 'boot-A',
        id: connection.linkTests.last!.id,
        state: 'sent',
        waitMs: 0,
        ...value,
      },
      now,
    );
  open('link-A', 0);
  return { connection, open, drain, status };
}
const ANSWER = {
  state: 'answered',
  waitMs: 5000,
  roundTripMs: 742,
  heardRssi: 81,
  heardSnr: 92,
  replyRssi: 88,
  replySnr: 98,
};

test('a link test is started once, polled, and reports how each side heard the other', () => {
  const { connection, drain, status } = board();
  connection.startLinkTest(NODE, 10);
  const [start] = drain();
  assert.equal(start.type === 'linkTest' && start.action, 1);
  assert.throws(() => connection.startLinkTest(NODE, 20), /already running/);
  connection.tick(500);
  assert.deepEqual(
    drain().map(message => message.type === 'linkTest' && message.action),
    [0],
  );
  status({ state: 'sent' }, 510);
  status(ANSWER, 800);
  assert.deepEqual(connection.linkTests.last, {
    id: connection.linkTests.last!.id,
    destination: NODE,
    state: 'answered',
    waitMs: 5000,
    roundTripMs: 742,
    heard: { rssi: -119, snr: -9 },
    reply: { rssi: -112, snr: -7.5 },
  });
  assert.throws(() => connection.startLinkTest(NODE, 900), /pause/);
  connection.tick(1500);
  assert.deepEqual(drain(), []);
  assert.equal(connection.linkTests.waitMs(5800), 0);
});

test('a lost link ends the test and nothing is sent again after reconnecting', () => {
  const { connection, open, drain, status } = board();
  connection.startLinkTest(NODE, 10);
  const id = connection.linkTests.last!.id;
  connection.close();
  assert.equal(connection.linkTests.last!.state, 'unknown');
  open('link-B', 1000);
  connection.tick(2000);
  assert.deepEqual(drain(), []);
  status({ ...ANSWER, id }, 2100);
  assert.equal(connection.linkTests.last!.state, 'unknown');
});

test('a silent board, a stale ID and an incomplete answer never become a result', () => {
  const { connection, status } = board();
  connection.startLinkTest(NODE, 10);
  status({ ...ANSWER, id: 'agent-A:1' }, 20);
  status({ ...ANSWER, replyRssi: undefined }, 20);
  status({ state: 'surprise' }, 20);
  assert.equal(connection.linkTests.last!.state, 'queued');
  connection.linkTests.tick(60010, {
    device: 'device-A',
    boot: 'boot-A',
    session: connection.sync.session,
  });
  assert.equal(connection.linkTests.last!.reason, 'no-status');
});

test('older firmware keeps its preset and refuses link tests before anything is sent', () => {
  const { connection, drain } = board(0, 'US915_LAB1');
  assert.throws(() => connection.startLinkTest(NODE, 10), /Update the device firmware/);
  const config = connection.sync.config!;
  assert.throws(
    () =>
      connection.configure({ ...config, radio: { ...config.radio!, preset: 'US915_LONG1' } }, 10),
    /radio preset/,
  );
  assert.deepEqual(drain(), []);
});

test('a field test records places and results, waits out a lost link and sums up', () => {
  const { connection, open, drain, status } = board();
  const field = new FieldTest(),
    target = { latitude: 40, longitude: -100 },
    near = { latitude: 40.01, longitude: -100, accuracy: 4 },
    far = { latitude: 40.02, longitude: -100, accuracy: 6 };
  field.start(NODE, '=Base, "one"', 1000, target);
  field.tick(connection, 10, 2000, near);
  assert.equal(drain().length, 1);
  status(ANSWER, 700);
  // The board asked for five seconds, and the position is where the test was sent.
  assert.equal(field.tick(connection, 710, 2700, far), true);
  assert.equal(drain().length, 0);
  field.tick(connection, 5700, 7700, far);
  assert.equal(drain().length, 1);
  status({ state: 'lost', reason: 'no-answer' }, 5800);
  field.tick(connection, 5810, 7810, far);
  connection.close();
  field.tick(connection, 5900, 7900, far);
  assert.equal(field.waitingFor, 'link');
  assert.deepEqual(
    field.run!.points.map(point => point.result),
    ['answered', 'lost', 'unknown'],
  );
  open('link-B', 6000);
  field.tick(connection, 6010, 8010, far);
  assert.equal(field.waitingFor, undefined);
  status({ state: 'rejected', reason: 'blocked' }, 6020);
  assert.equal(field.tick(connection, 6030, 8030, far), false);
  assert.equal(field.waitingFor, 'blocked');
  const summary = summarizeFieldTest(field.run!.points);
  assert.deepEqual(
    [summary.answered, summary.lost, summary.unmeasured, summary.rate],
    [1, 1, 1, 0.5],
  );
  assert.ok(Math.abs(summary.farthest! - 1112) < 1);
  const csv = fieldTestCsv(field.run!).split('\r\n');
  assert.equal(csv.length, 5);
  assert.match(csv[1], /,"'=Base, ""one""",answered,,40\.01,-100,4,1112,742,-119,-9,-112,-7\.5,/);
  field.stop();
  assert.equal(field.tick(connection, 9999, 9999, far), false);
});

test("a field test keeps the other board's long pause after a lost test", () => {
  const { connection, drain, status } = board();
  const field = new FieldTest();
  field.start(NODE, 'Base', 1000);
  field.tick(connection, 10, 2000);
  assert.equal(drain().length, 1);
  status({ ...ANSWER, waitMs: 35000 }, 700);
  field.tick(connection, 710, 2700);
  assert.equal(field.slowMs, 35000);
  field.tick(connection, 35710, 37700);
  assert.equal(drain().length, 1);
  // This board is ready again at once, but the other one may have answered and be out of airtime.
  status({ state: 'lost', reason: 'no-answer', waitMs: 0 }, 40000);
  assert.equal(field.tick(connection, 40010, 42000), true);
  field.tick(connection, 71000, 73000);
  assert.equal(drain().length, 0);
  field.tick(connection, 71710, 73710);
  assert.equal(drain().length, 1);
  // Boost turned off: the next answer brings the usual pace back.
  status(ANSWER, 72400);
  field.tick(connection, 72410, 74400);
  assert.equal(field.slowMs, undefined);
  assert.equal(field.run!.points.length, 3);
});
