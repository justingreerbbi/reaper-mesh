/**
 * Two-board channel ID check (D45): existing channels after upgrade, membership, joining by
 * invite in a different slot, encrypted delivery over hidden headers (D77), persistence. Requires
 * confirmed US antennas on both boards. Restores each board's original channel table.
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { formatInvite, parseInvite } from '../agents/web/channel-invite.ts';
import { EncryptionVault } from '../agents/web/encryption.ts';
import type { Config } from '../packages/agent-core/sync.ts';
import { newChannelId, channelList, withChannel } from '../packages/protocol/radio-config.ts';
import { openBoard } from './hardware-port.ts';

const [python, heltecPort, tbeamPort] = process.argv.slice(2);
if (!python || !heltecPort || !tbeamPort || heltecPort === tbeamPort)
  throw new Error('usage: node tools/hardware-channel-smoke.ts PYTHON HELTEC_PORT TBEAM_PORT');
class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}
type Board = Awaited<ReturnType<typeof openBoard>>;
const opened: Board[] = [];
const originals: Config[] = [];
const results: Record<string, unknown>[] = [];
let reopening: Board | undefined; // Deliberately closed, so its state is not a failure.
const SLOTS = [4, 7]; // Deliberately different: a joined channel is not tied to a slot.
const NAME = 'QaRidge';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const bytesHex = (bytes: Uint8Array) =>
  Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
function note(result: Record<string, unknown>) {
  results.push(result);
  console.log(JSON.stringify(result));
}
async function waitFor(test: () => boolean, what: string, timeout = 65000) {
  const until = performance.now() + timeout;
  while (!test()) {
    if (
      performance.now() > until ||
      opened.some(board => board !== reopening && board.connection.sync.state === 'disconnected')
    )
      throw new Error(
        `${what} timed out/disconnected: ` +
          opened
            .map(board => board.connection.error ?? board.connection.radioInfo?.reason)
            .join(', '),
      );
    await sleep(25);
  }
}
async function save(board: Board, config: Config) {
  const id = board.adapter.configure(config);
  await waitFor(() => board.connection.commands.status(id).outcome !== 'pending', 'save', 10000);
  assert.equal(board.connection.commands.status(id).outcome, 'committed');
  await waitFor(() => board.connection.sync.state === 'ready', 'resync', 10000);
  await waitFor(() => board.connection.radioInfo?.reason === 'ready', 'radio', 10000);
}
async function open(port: string) {
  const board = await openBoard(python, port);
  try {
    await waitFor(() => board.connection.radioInfo?.reason === 'ready', 'radio', 10000);
  } catch (error) {
    await board.adapter.disconnect();
    throw error;
  }
  return board;
}
async function outcome(sender: Board, id: string) {
  await waitFor(
    () =>
      ['acknowledged', 'transmitted', 'failed', 'rejected', 'unknown'].includes(
        sender.connection.messaging.history.find(item => item.id === id)?.state ?? '',
      ),
    'send',
  );
  return sender.connection.messaging.history.find(item => item.id === id)!;
}
/** Gives a board what it needs to recognize the channel, as each app does when it connects. */
async function address(board: Board, vault: EncryptionVault) {
  board.connection.setAddresses({ channels: vault.addressKeys(), people: [] });
  await waitFor(() => board.connection.addressesReady, 'address keys', 10000);
}
/** Encrypted on the private channel, from one board to the other. */
async function onChannel(from: number, vaults: EncryptionVault[], channel: number, label: string) {
  const sender = opened[from],
    receiver = opened[1 - from];
  const text = `Reaper encrypted ${crypto.randomUUID()}`;
  const payload = vaults[from].encrypt(text, channel, sender.connection.device!);
  const id = sender.adapter.sendMessagePayload(payload, 'broadcast', channel);
  const status = await outcome(sender, id);
  assert.equal(status.state, 'transmitted', status.reason);
  const heard = () =>
    receiver.connection.inbox.history.find(item => item.payloadHex === bytesHex(payload));
  await waitFor(() => !!heard(), 'inbox');
  const item = heard()!;
  assert.equal(item.channel, channel);
  const read = vaults[1 - from].decrypt(payload, item.channel, item.origin, 'broadcast');
  assert.equal(read.text, text);
  note({ check: label, from: sender.connection.device, decrypted: true });
}
async function direct(sender: Board, receiver: Board, channel: number, label: string) {
  const text = `Reaper ${label} ${crypto.randomUUID()}`;
  const id = sender.adapter.sendOpenForTest(text, receiver.connection.device!, channel);
  const status = await outcome(sender, id);
  await waitFor(
    () => sender.connection.messaging.history.find(item => item.id === id)?.state !== 'transmitted',
    'ack',
  );
  const final = sender.connection.messaging.history.find(item => item.id === id)!;
  assert.equal(final.state, 'acknowledged', `${label}: ${status.reason}`);
  await waitFor(
    () => receiver.connection.inbox.history.some(item => item.messageId === final.messageId),
    'inbox',
  );
  const item = receiver.connection.inbox.history.find(m => m.messageId === final.messageId)!;
  assert.equal(item.text, text);
  assert.equal(item.channel, channel);
  note({ check: label, from: sender.connection.device, channel, outcome: 'acknowledged+inbox' });
}
try {
  opened.push(await open(heltecPort), await open(tbeamPort));
  for (const [index, board] of opened.entries()) {
    assert.match(board.connection.capabilities?.firmware ?? '', /-reaper-mesh-v0\.([3-9]|\d\d)\./);
    assert.equal(board.connection.supportsChannelIds, true);
    originals[index] = board.connection.sync.config!;
    assert.equal(originals[index].radio?.mode, 'mesh');
  }
  for (const source of [0, 1]) await direct(opened[source], opened[1 - source], 0, 'Public');

  // A new channel exists only on the Heltec: the T-Beam must ignore it.
  const taken = originals.flatMap(config => channelList(config.radio!).map(c => c.id));
  const channel = newChannelId(taken);
  assert.ok(SLOTS.every((slot, i) => !originals[i].radio!.channels.split('|')[slot]));
  await save(opened[0], {
    ...opened[0].connection.sync.config!,
    radio: withChannel(opened[0].connection.sync.config!.radio!, SLOTS[0], NAME, channel),
  });
  const vaults = [
    new EncryptionVault(new MemoryStorage()),
    new EncryptionVault(new MemoryStorage()),
  ];
  vaults[0].generate(channel);
  // Without the channel's address key a board refuses, rather than name the channel on the air.
  const early = await outcome(
    opened[0],
    opened[0].adapter.sendMessage('Reaper early', 'broadcast', channel),
  );
  assert.equal(early.state, 'rejected');
  note({ check: 'no address key', outcome: early.state, reason: early.reason });
  await address(opened[0], vaults[0]);
  const count = opened[1].connection.inbox.history.length;
  const outsider = vaults[0].encrypt('outsider', channel, opened[0].connection.device!);
  const unseen = await outcome(
    opened[0],
    opened[0].adapter.sendMessagePayload(outsider, 'broadcast', channel),
  );
  assert.equal(unseen.state, 'transmitted');
  await sleep(8000);
  assert.equal(opened[1].connection.inbox.history.length, count);
  note({ check: 'non-member ignores channel', channel: channel.toString(16), heardBy: 'nobody' });
  // A device refuses to send on a channel it has not joined.
  const refused = await outcome(
    opened[1],
    opened[1].adapter.sendMessage('Reaper refused', 'broadcast', channel),
  );
  assert.equal(refused.state, 'rejected');
  note({ check: 'non-member cannot send', outcome: refused.state, reason: refused.reason });

  // Join by invite, with a key, in a different slot.
  const invite = parseInvite(
    formatInvite({ id: channel, name: NAME, key: vaults[0].exportBundle(channel) }),
  );
  vaults[1].importBundle(invite.key!, invite.id);
  await save(opened[1], {
    ...opened[1].connection.sync.config!,
    radio: withChannel(opened[1].connection.sync.config!.radio!, SLOTS[1], invite.name, invite.id),
  });
  note({ check: 'joined by invite', channel: channel.toString(16), slots: SLOTS });

  await address(opened[1], vaults[1]);
  for (const source of [0, 1]) await onChannel(source, vaults, channel, 'joined');

  // The table survives a reset: opening the port reboots the board and reloads record 6.
  for (const [index, port] of [heltecPort, tbeamPort].entries()) {
    const before = opened[index].connection.sync.boot;
    reopening = opened[index];
    await reopening.adapter.disconnect();
    opened[index] = await open(port);
    reopening = undefined;
    assert.notEqual(opened[index].connection.sync.boot, before);
    assert.ok(
      channelList(opened[index].connection.sync.config!.radio!).some(
        c => c.id === channel && c.slot === SLOTS[index] && c.name === NAME,
      ),
    );
  }
  note({ check: 'channel survives reset', slots: SLOTS });
  // The keys were only in memory, so both boards need them again.
  for (const index of [0, 1]) await address(opened[index], vaults[index]);
  await onChannel(0, vaults, channel, 'after reset');
  // Removing the channel from the T-Beam makes it a non-member again, without touching the others.
  await save(opened[1], {
    ...opened[1].connection.sync.config!,
    radio: withChannel(opened[1].connection.sync.config!.radio!, SLOTS[1], '', 0),
  });
  assert.ok(!channelList(opened[1].connection.sync.config!.radio!).some(c => c.id === channel));
  const removed = await outcome(
    opened[1],
    opened[1].adapter.sendMessage('Reaper after removal', 'broadcast', channel),
  );
  assert.equal(removed.state, 'rejected');
  const before = opened[1].connection.inbox.history.length;
  const late = vaults[0].encrypt('after removal', channel, opened[0].connection.device!);
  await outcome(opened[0], opened[0].adapter.sendMessagePayload(late, 'broadcast', channel));
  await sleep(8000);
  assert.equal(opened[1].connection.inbox.history.length, before);
  await direct(opened[0], opened[1], 0, 'Public after removal');
  note({ check: 'removed channel', sends: removed.state, heardBy: 'nobody', others: 'unchanged' });
  await writeFile(
    'build/channel-smoke.json',
    JSON.stringify({ time: new Date().toISOString(), results, relayQualified: false }, null, 2) +
      '\n',
  );
} finally {
  // Only the channel table changed, so put back exactly that.
  for (const [index, board] of opened.entries()) {
    try {
      const config = board.connection.sync.config;
      if (
        config?.radio &&
        originals[index] &&
        board.connection.sync.state === 'ready' &&
        config.radio.channelIds !== originals[index].radio!.channelIds
      )
        await save(board, {
          ...config,
          radio: {
            ...config.radio,
            channels: originals[index].radio!.channels,
            channelIds: originals[index].radio!.channelIds,
          },
        });
    } catch (error) {
      process.exitCode = 1;
      console.error('Verify the original channel table was restored:', error);
    }
  }
  for (const board of opened) await board.adapter.disconnect();
}
