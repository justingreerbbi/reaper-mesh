/**
 * Public with Meshtastic and MeshCore on two real boards (D75). A Heltec V4 on USB, and beside it a
 * board running Meshtastic, MeshCore or Reaper Mesh. Requires confirmed US antennas on both.
 *
 *   meshtastic, meshcore: messages both ways on that network's default public channel, with the
 *     V4's switch on. Strangers may hear these channels, so keep the count small.
 *   reaper: how many of another Reaper board's messages the V4 hears with the switch off, then on.
 *
 * Uses Low power, and a test name instead of the V4's own. Restores the V4's settings at the end.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Config } from '../packages/agent-core/sync.ts';
import { openBoard } from './hardware-port.ts';

const USAGE =
  'usage: node tools/hardware-other-networks.ts PYTHON V4_PORT meshtastic|meshcore|reaper PEER_PORT PEER_PYTHON [COUNT]';
const [python, v4Port, network, peerPort, peerPython, countText = '20'] = process.argv.slice(2);
const count = Number(countText);
if (
  !peerPython ||
  !['meshtastic', 'meshcore', 'reaper'].includes(network) ||
  v4Port === peerPort ||
  !(count >= 1 && count <= 100)
)
  throw new Error(USAGE);
// Boost allows sending for only 1% of the time, too little for a count.
const TEST_RADIO = { mode: 'mesh', level: 'low', boost: false, preset: 'US915_LONG1' } as const;
const run = crypto.randomUUID().slice(0, 4);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Uneven gaps, so the messages can't fall in step with the radio's turns. */
const gap = (ms: number) => sleep(ms + Math.random() * ms);
type Board = Awaited<ReturnType<typeof openBoard>>;
async function waitFor(test: () => boolean, what: string, timeout = 15000) {
  const until = performance.now() + timeout;
  while (!test()) {
    if (performance.now() > until) throw new Error(`${what} timed out`);
    await sleep(25);
  }
}
async function save(board: Board, config: Config) {
  const id = board.adapter.configure(config);
  const status = () => board.connection.commands.status(id);
  await waitFor(() => status().outcome !== 'pending', 'Saving settings');
  assert.equal(status().outcome, 'committed');
  await waitFor(() => board.connection.sync.state === 'ready', 'Settings');
}
/** The V4 bench build swaps "ready" for its counts for a while in each minute. */
const counts = new Map<string, string>();
function watchCounts(board: Board) {
  const timer = setInterval(() => {
    const reason = board.connection.radioInfo?.reason ?? '';
    const net = /^net\d/.exec(reason)?.[0];
    if (net) counts.set(net, reason);
  }, 200);
  return () => clearInterval(timer);
}
const ready = (board: Board) =>
  waitFor(() => board.connection.radioInfo?.reason === 'ready', 'Radio ready', 30000);
/** Sends one message and waits until the board has put it on the air, which its airtime limit delays. */
async function broadcast(board: Board, text: string) {
  await ready(board);
  const id = board.adapter.sendMessage(text);
  const state = () => board.connection.messaging.history.find(item => item.id === id)?.state;
  await waitFor(
    () => ['transmitted', 'failed', 'rejected', 'unknown'].includes(state() ?? ''),
    `Sending "${text}"`,
    60000,
  );
  assert.equal(state(), 'transmitted', `"${text}" was not sent`);
}
/** Frames the radio has received since it started, from a status read after this call. */
async function framesHeard(board: Board) {
  const old = board.connection.radioInfo;
  await waitFor(() => !!board.connection.radioInfo && board.connection.radioInfo !== old, 'Status');
  return board.connection.radioInfo!.received;
}
function report(label: string, wanted: readonly string[], texts: readonly string[]) {
  const missed = wanted.filter(text => !texts.some(heard => heard.includes(text)));
  const repeats = wanted.filter(text => texts.filter(heard => heard.includes(text)).length > 1);
  console.log(
    JSON.stringify({
      check: label,
      sent: wanted.length,
      heard: wanted.length - missed.length,
      missed,
      repeats,
    }),
  );
}
const numbered = (tag: string) =>
  Array.from({ length: count }, (_, i) => `test ${run}${tag}${String(i + 1).padStart(3, '0')}`);

const v4 = await openBoard(python, v4Port);
const original = v4.connection.sync.config!;
const stopCounts = watchCounts(v4);
const v4Texts = () => v4.connection.inbox.history.map(item => item.text);
const closers: (() => Promise<unknown> | void)[] = [];
let peerOriginal: Config | undefined, reaper: Board | undefined;
try {
  assert.ok(v4.connection.supportsOtherNetworks, 'This V4 firmware cannot use other networks');
  assert.equal(original.region, 'US');
  assert.ok(original.radio);
  const base: Config = {
    ...original,
    label: 'RM test V4',
    radio: { ...original.radio, ...TEST_RADIO },
  };
  if (network === 'reaper') {
    const peer = (reaper = await openBoard(python, peerPort));
    peerOriginal = peer.connection.sync.config!;
    assert.ok(peerOriginal.radio);
    await save(peer, {
      ...peerOriginal,
      radio: { ...peerOriginal.radio, ...TEST_RADIO },
    });
    for (const otherNetworks of [false, true]) {
      await save(v4, { ...base, otherNetworks });
      await ready(v4);
      const wanted = numbered(otherNetworks ? 'n' : 'f');
      const before = await framesHeard(v4);
      for (const text of wanted) {
        await broadcast(peer, text);
        await gap(1500);
      }
      await sleep(5000);
      report(`Reaper to V4, switch ${otherNetworks ? 'on' : 'off'}`, wanted, v4Texts());
      // The inbox takes about 8 messages every 2 minutes, so what the radio itself heard is the
      // measure here. It includes frames from any other Reaper board nearby.
      console.log(
        JSON.stringify({ sent: count, framesHeardByRadio: (await framesHeard(v4)) - before }),
      );
    }
  } else {
    await save(v4, { ...base, otherNetworks: true });
    await ready(v4);
    const child = spawn(peerPython, ['-u', 'tools/other-network-peer.py', network, peerPort], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    closers.push(() => void child.stdin.end());
    const peerTexts: string[] = [];
    let peerReady = false,
      ended = false;
    child.on('exit', () => (ended = true));
    createInterface({ input: child.stdout }).on('line', line => {
      console.log(line);
      if (!line.startsWith('{')) return;
      const value = JSON.parse(line) as { ready?: boolean; heard?: string };
      if (value.ready) peerReady = true;
      if (value.heard !== undefined) peerTexts.push(value.heard);
    });
    await waitFor(() => peerReady || ended, `${network} board`, 60000);
    assert.ok(!ended, `The ${network} board could not be used`);
    const toV4 = numbered('a');
    for (const text of toV4) {
      child.stdin.write(`${text}\n`);
      await gap(2500);
    }
    await sleep(5000);
    report(`${network} to V4`, toV4, v4Texts());
    console.log(
      JSON.stringify(
        v4.connection.inbox.history
          .filter(item => item.text.includes(run))
          .slice(-2)
          .map(({ origin, messageId, destination, text }) => ({
            origin,
            messageId,
            destination,
            text,
          })),
      ),
    );
    const fromV4 = numbered('b');
    for (const text of fromV4) {
      await broadcast(v4, text);
      await gap(5000);
    }
    await sleep(8000);
    report(`V4 to ${network}`, fromV4, peerTexts);
  }
} finally {
  stopCounts();
  console.log('Radio turns:', [...counts.values()].join(' ') || 'not a bench build');
  for (const close of closers) await close();
  for (const [board, config] of [
    [v4, original],
    [reaper, peerOriginal],
  ] as const) {
    if (!board || !config) continue;
    try {
      await save(board, config);
    } catch (error) {
      process.exitCode = 1;
      console.error('Check that this board has its own settings back:', error);
    }
    await board.adapter.disconnect();
  }
}
