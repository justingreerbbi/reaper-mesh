/**
 * Repeater mode (D90) on three boards on one desk, in Open mode. Opening the ports restarts each
 * board once at most, and each run opens them once.
 *
 *   path   The ends run the relay test build (REAPER_RELAY_TEST=1 bash tools/build-firmware.sh
 *          BOARD), so messages between them arrive only through the repeater. Direct messages and
 *          Public go both ways, and a private message shows the repeater on its route.
 *   check  Every board runs normal firmware. An end checks the repeater, the repeater is turned off
 *          and its settings compared, and then all three send to each other.
 *
 * A board with no region or network is set to US and Open mode first. Radio settings are put back.
 */
import assert from 'node:assert/strict';
import { RepeaterCheck } from '../packages/agent-core/repeater.ts';
import { pathNodes } from '../packages/agent-core/route-path.ts';
import { PRIVATE_MAGIC, PRIVATE_OVERHEAD_BYTES } from '../packages/protocol/private-message.ts';
import { hmacSha256 } from '../agents/web/team.ts';
import sodium from 'libsodium-wrappers-sumo';
import { Bench, type Board } from './hardware-relay.ts';

const [python, phase, ...ports] = process.argv.slice(2);
if (!python || !['path', 'check'].includes(phase) || ports.length !== 3)
  throw new Error(
    'usage: node tools/hardware-repeater.ts PYTHON path|check END_A_PORT REPEATER_PORT END_C_PORT',
  );

const bench = new Bench();
await sodium.ready;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const id = (board: Board) => board.connection.device!;
const pass = (check: string, ok: boolean, detail: Record<string, unknown>) => {
  if (!ok) bench.failures.push(check);
  bench.note({ check, ...detail, outcome: ok ? 'pass' : 'FAIL' });
};

/** A radio out of the box: US and Open mode, like the app's setup. */
async function ready(board: Board) {
  const { connection } = board;
  if (connection.network?.networkMode !== 1) {
    assert.equal(connection.network?.networkMode, 0, `${bench.name(board)} is on a team`);
    await bench.waitFor(() => !connection.networkBusy, 'network query', 10000, [board]);
    board.adapter.chooseOpenMode();
    await bench.waitFor(() => connection.network?.networkMode === 1, 'Open mode', 10000, [board]);
  }
  const config = connection.sync.config!;
  if (config.region === 'UNSET' || config.radio!.mode !== 'mesh')
    await bench.save(board, {
      ...config,
      region: 'US',
      radio: { ...config.radio!, mode: 'mesh' },
    });
}

async function setRepeater(board: Board, repeater: boolean) {
  await bench.save(board, { ...board.connection.sync.config!, repeater });
  await bench.radioReason(board, repeater ? 'repeater' : 'ready');
}

async function check(from: Board, node: string) {
  const asked = new RepeaterCheck();
  asked.start(node, from.now());
  while (asked.asking) {
    asked.tick(from.connection, from.now());
    await sleep(100);
  }
  return asked.last!;
}

/** A private frame with made-up contents: the radios only carry it. */
function sealed() {
  const bytes = crypto.getRandomValues(new Uint8Array(PRIVATE_OVERHEAD_BYTES + 24));
  bytes.set(PRIVATE_MAGIC);
  bytes[PRIVATE_MAGIC.length] = 1;
  return bytes;
}
async function shownRoute(label: string, sender: Board, receiver: Board, relay: Board) {
  const sent = sender.adapter.sendMessagePayload(sealed(), id(receiver), 0, false, true);
  const entry = () => bench.status(sender, sent);
  await bench.waitFor(
    () => ['acknowledged', 'failed', 'rejected', 'unknown'].includes(entry()?.state ?? ''),
    label,
  );
  await bench.happens(() => !!entry()?.pathKey, 15000);
  const { state, reason, pathKey, path, route } = entry()!;
  const nodes = pathKey
    ? pathNodes(hmacSha256, { pathKey, ...(path ? { path } : {}) }, bench.boards.map(id))
    : undefined;
  // The inbox is read every half second or so, after the sender may already have its answer.
  const arrived = await bench.happens(
    () => bench.count(receiver, item => item.messageId === entry()!.messageId) > 0,
    10000,
  );
  pass(label, state === 'acknowledged' && arrived && nodes?.join() === id(relay), {
    from: id(sender),
    to: id(receiver),
    state,
    reason,
    route,
    shown: nodes ?? 'not known',
  });
}

try {
  const isolated = phase === 'path';
  const { a, relay: repeater, c } = await bench.open(python, ports, { isolated, ready });
  // Low power on a desk, and nothing that would make an end miss a frame or wait to send.
  for (const end of [a, c]) {
    const config = end.connection.sync.config!;
    await bench.save(end, {
      ...config,
      radio: { ...config.radio!, mode: 'mesh', level: 'low', boost: false, relay: false },
      ...(config.otherNetworks ? { otherNetworks: false } : {}),
    });
  }
  const stored = repeater.connection.sync.config!;
  await setRepeater(repeater, true);
  const before = repeater.connection.radioInfo!;
  pass('repeater on', before.reason === 'repeater' && before.uptime !== undefined, {
    uptime: before.uptime,
    forwarded: before.forwarded,
    batteryPercent: before.batteryPercent,
    batteryMv: before.batteryMv,
    sending: repeater.connection.messageBlockReason,
  });

  if (isolated) {
    for (const bytes of [60, 1024]) {
      await bench.direct('direct through the repeater', a, c, repeater, bytes);
      await bench.direct('direct through the repeater', c, a, repeater, bytes);
    }
    await bench.refillBudgets();
    // It takes nothing in, so a broadcast isn't in its inbox.
    await bench.broadcast('Public through the repeater', a, c, repeater, false);
    await bench.broadcast('Public through the repeater', c, a, repeater, false);
    // The key both people would have worked out. It is kept in memory only.
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
    a.connection.setAddresses({ channels: [], people: [{ node: id(c), key }] });
    c.connection.setAddresses({ channels: [], people: [{ node: id(a), key }] });
    await sleep(3000);
    for (const turn of ['first', 'learned'])
      for (const [from, to] of [
        [a, c],
        [c, a],
      ])
        await shownRoute(`private, ${turn}: route shown`, from, to, repeater);
    await sleep(3000);
    const { forwarded } = repeater.connection.radioInfo!;
    pass('it counts what it passed on', (forwarded ?? 0) > (before.forwarded ?? 0), { forwarded });
  } else {
    for (const from of [a, c]) {
      const { node: _, ...answer } = await check(from, id(repeater));
      pass('Check on the repeater', answer.state === 'answered', { from: id(from), ...answer });
    }
    const unread = `Reaper to a repeater ${crypto.randomUUID()}`;
    const toRepeater = a.adapter.sendOpenForTest(unread, id(repeater), 0);
    await bench.waitFor(
      () =>
        ['acknowledged', 'failed', 'rejected', 'unknown'].includes(
          bench.status(a, toRepeater)?.state ?? '',
        ),
      'message to the repeater',
      // On Long range a radio keeps trying for up to 180 seconds.
      200000,
    );
    pass(
      'a message to the repeater is not confirmed',
      bench.status(a, toRepeater)!.state === 'failed' &&
        bench.count(repeater, item => item.text === unread) === 0,
      { state: bench.status(a, toRepeater)!.state },
    );
    await setRepeater(repeater, false);
    assert.deepEqual(
      { ...repeater.connection.sync.config, revision: 0 },
      { ...stored, revision: 0 },
      'its settings came back changed',
    );
    pass('turned off, settings back', true, {});
    // An ordinary radio answers strangers only while it replies to discovery (D77).
    const ordinary = repeater.connection.sync.config!;
    await bench.save(repeater, {
      ...ordinary,
      discovery: { ...ordinary.discovery!, respond: true },
    });
    const plain = await check(a, id(repeater));
    pass("Check on a radio that isn't one", plain.state === 'plain', { state: plain.state });
    await bench.refillBudgets();
    const [x, y, z] = [a, repeater, c];
    for (const [from, to] of [
      [x, y],
      [y, z],
      [z, x],
      [y, x],
      [z, y],
      [x, z],
    ])
      await bench.direct('three radios, direct', from, to, repeater, 60);
    for (const from of [x, y, z]) {
      const text = `Reaper to all ${crypto.randomUUID()}`;
      from.adapter.sendMessage(text, 'broadcast', 0);
      const others = [x, y, z].filter(board => board !== from);
      const got = () => others.map(board => bench.count(board, item => item.text === text));
      await bench.happens(() => got().every(copies => copies > 0), 20000);
      await sleep(3000);
      pass(
        'three radios, Public',
        got().every(copies => copies === 1),
        { from: id(from), copies: got() },
      );
    }
  }
  await bench.report(`build/repeater-${phase}.json`, { network: 'open' });
} catch (error) {
  bench.diagnose();
  process.exitCode = 1;
  throw error;
} finally {
  await bench.close();
}
