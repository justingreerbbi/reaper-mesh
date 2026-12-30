// The radio is told how to recognize packets that don't name anyone (D77).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AddressSync } from '../../packages/agent-core/addresses.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { channelList } from '../../packages/protocol/radio-config.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';
import { meet, ALICE, BOB } from './private-people.ts';

const key = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
type Load = NonNullable<ReturnType<AddressSync['tick']>>;
/** Runs the exchange with a radio that answers as `answer` says. */
function settle(sync: AddressSync, answer: (load: Load) => string = () => 'ok') {
  const sent: Load[] = [];
  for (let now = 0; now < 40; now++) {
    const load = sync.tick(now);
    if (!load) break;
    sent.push(load);
    const state = answer(load);
    sync.receive(
      {
        type: 'addressStatus',
        boot: 'b',
        request: load.request,
        state,
        channels: 0,
        people: 0,
      } as never,
      now,
    );
  }
  return sent;
}

test('every channel and person goes to the radio once, and again on a new connection', () => {
  const sync = new AddressSync();
  assert.equal(sync.ready, false);
  sync.want({
    channels: [{ channel: 5, key: key(1) }],
    people: [
      { node: ALICE, key: key(2) },
      { node: BOB, key: key(3) },
    ],
  });
  assert.equal(settle(sync).length, 3);
  assert.ok(sync.ready);
  assert.ok(sync.holds('broadcast', 5) && sync.holds(ALICE, 0));
  assert.ok(!sync.holds('broadcast', 6));
  assert.equal(settle(sync).length, 0);
  sync.reset();
  assert.ok(!sync.ready && !sync.holds('broadcast', 5));
  assert.equal(settle(sync).length, 3);
});

test('one that was taken away is cleared from the radio, and a changed one is replaced', () => {
  const sync = new AddressSync();
  sync.want({ channels: [{ channel: 5, key: key(1) }], people: [{ node: ALICE, key: key(2) }] });
  settle(sync);
  sync.want({ channels: [{ channel: 5, key: key(9) }], people: [{ node: ALICE, key: key(2) }] });
  assert.deepEqual(
    settle(sync).map(load => load.action),
    [1],
  );
  sync.want({ channels: [], people: [{ node: ALICE, key: key(2) }] });
  assert.deepEqual(
    settle(sync).map(load => load.action),
    [0, 2],
  );
  assert.ok(sync.ready && !sync.holds('broadcast', 5));
});

test('a radio another app filled is started over, and one that refuses is left alone for a while', () => {
  const sync = new AddressSync();
  sync.want({ channels: [{ channel: 5, key: key(1) }], people: [] });
  let full = true;
  const sent = settle(sync, load => {
    if (load.action === 0) full = false;
    return full ? 'full' : 'ok';
  });
  assert.deepEqual(
    sent.map(load => load.action),
    [1, 0, 1],
  );
  assert.ok(sync.ready);
  const refused = new AddressSync();
  refused.want({ channels: [{ channel: 5, key: key(1) }], people: [] });
  assert.equal(settle(refused, () => 'invalid').length, 1);
  assert.equal(refused.tick(1000), undefined);
  assert.ok(refused.tick(6000));
});

test('a private channel is refused until the radio has its address, and Public never needs one', async () => {
  const device = new FieldDevice({ pace: 0, scenario: false });
  const adapter = new SerialAdapter();
  const { connection } = adapter;
  await adapter.connect(device.createPort(), 'link-1');
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(done());
  };
  await until(() => connection.sync.state === 'ready');
  assert.ok(connection.addressBlock('broadcast', 5));
  assert.equal(connection.addressBlock('broadcast', 0), undefined);
  // More than a radio has room for, because the app keeps the keys of channels that were removed.
  const removed = Array.from({ length: 8 }, (_, n) => ({ channel: n + 1, key: key(n + 2) }));
  const { id } = channelList(connection.sync.config!.radio!)[1];
  connection.setAddresses({ channels: [...removed, { channel: id, key: key(1) }], people: [] });
  await until(() => connection.addressesReady);
  assert.equal(connection.addressBlock('broadcast', id), undefined);
  assert.deepEqual([...device.addresses], [[String(id), key(1)]]);
  await adapter.disconnect();
});

test('headers name both ends only until each person has shown they hold the other’s key', () => {
  const { air, alice, bob } = meet();
  const flags: { to: string; kind: number; open: boolean | undefined }[] = [];
  const link = alice.link.bind(alice);
  alice.link = () => {
    const real = link();
    return {
      ...real,
      send: (payload, to, channel, open) => {
        flags.push({ to, kind: payload[4], open });
        return real.send(payload, to, channel, open);
      },
    };
  };
  assert.equal(alice.engine.needsOpen(ALICE, BOB), true);
  alice.say(BOB, 'First');
  air.run();
  assert.equal(alice.engine.needsOpen(ALICE, BOB), false, 'their receipt proved it');
  assert.equal(bob.engine.needsOpen(BOB, ALICE), false);
  alice.say(BOB, 'Second');
  air.run();
  assert.deepEqual(
    flags.map(row => !!row.open),
    [true, true, false],
  );
  assert.equal(alice.engine.addressKeys(ALICE)[0].key, bob.engine.addressKeys(BOB)[0].key);
});
