/**
 * Wireless update check on a real radio (D91), with the real agent code. Each image file is sent in
 * turn and has to end as its word says: `done`, `back` (the radio returns to what it had), or a
 * reason the radio gives for refusing it. `cut:` before a word drops the link part way once, and
 * `first` checks that the radio asks for its button. Over Bluetooth, allow updates without the
 * button over USB before this (`allow`), and pair this computer. `done` only compares versions:
 * after sending the version a board already has, read its otadata to see that it kept the new copy.
 *
 * node tools/hardware-firmware-update.ts PYTHON PORT|ble [allow|disallow] [WORD=IMAGE.bin ...]
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFirmwareName } from '../packages/protocol/firmware-update.ts';
import { openBleBoard, openBoard, type Board } from './hardware-port.ts';

const [python, port, ...steps] = process.argv.slice(2);
if (!python || !port || !steps.length)
  throw new Error(
    'usage: node tools/hardware-firmware-update.ts PYTHON PORT|ble [allow|disallow] [WORD=IMAGE.bin ...]',
  );
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const open = () => (port === 'ble' ? openBleBoard(python, 30) : openBoard(python, port));
let board: Board = await open();
const config = JSON.stringify(board.connection.sync.config);
async function waitFor(test: () => boolean, what: string, timeout: number) {
  const until = performance.now() + timeout;
  while (!test()) {
    if (performance.now() > until) throw new Error(`${what} timed out`);
    await sleep(25);
  }
}
/** A new link for the same session, because the transfer has to survive a lost one. */
async function reopen(job: Board['connection']['firmwareUpdate'], wait = 2000) {
  await board.adapter.disconnect().catch(() => {});
  for (let tries = 0; ; tries++) {
    await sleep(wait);
    try {
      board = await open();
      break;
    } catch (error) {
      if (tries === 20) throw error;
    }
  }
  Object.assign(board.connection, { firmwareUpdate: job });
}
for (const step of steps) {
  if (step === 'allow' || step === 'disallow') {
    board.adapter.allowUpdates(step === 'allow');
    const want = step === 'allow' ? 1 : 0;
    await waitFor(() => board.connection.firmwareUpdate.status?.allowed === want, step, 5000);
    console.log(JSON.stringify({ step, ok: true }));
    continue;
  }
  const [words, file] = step.split('=');
  const cut = words.startsWith('cut:');
  const want = words.replace('cut:', '');
  const data = new Uint8Array(readFileSync(file));
  const name = readFirmwareName(data);
  assert.ok(name, `${file} has no Reaper Mesh name`);
  const sha256 = createHash('sha256').update(data).digest('hex');
  const started = performance.now();
  const seconds = () => Math.round((performance.now() - started) / 100) / 10;
  const update = board.connection.firmwareUpdate;
  board.adapter.startUpdate({ ...name, data, sha256 });
  const job = update.job!;
  let sent = 0;
  let resumed: number | undefined;
  let dropped = !cut;
  while (!['done', 'failed'].includes(job.phase)) {
    await sleep(25);
    if (performance.now() - started > 900000) throw new Error(`${step} timed out`);
    if (!dropped && job.received > data.length * 0.4) {
      dropped = true;
      // Opening a USB port can restart the board, which is not the lost link this is about.
      if (port === 'ble') await reopen(update);
      else {
        board = await board.relink();
        Object.assign(board.connection, { firmwareUpdate: update });
      }
      await waitFor(() => job.phase === 'sending', 'resume', 20000);
      resumed = job.received;
      assert.ok(resumed > data.length * 0.3, `resumed at ${resumed}`);
    }
    if (job.phase === 'restarting' && !sent) sent = seconds();
    if (job.phase === 'restarting' || job.phase === 'waiting') {
      await waitFor(
        () => !board.adapter.active || ['done', 'failed'].includes(job.phase),
        'restart',
        10000,
      ).catch(() => {});
      // Opening the port restarts some boards, and during its trial that ends new firmware.
      if (!['done', 'failed'].includes(job.phase)) await reopen(update, 10000);
    }
  }
  const outcome = job.phase === 'done' ? 'done' : job.reason === 'went-back' ? 'back' : job.reason;
  console.log(
    JSON.stringify({
      step: words,
      file: name.firmware,
      outcome,
      bytes: data.length,
      sendSeconds: sent || undefined,
      seconds: seconds(),
      resumed,
      runs: board.connection.capabilities?.firmware,
      radio: board.connection.radioInfo?.state,
    }),
  );
  assert.equal(outcome, want);
}
assert.equal(JSON.stringify(board.connection.sync.config), config, 'the settings changed');
console.log(JSON.stringify({ settings: 'unchanged' }));
await board.adapter.disconnect();
process.exit(0);
