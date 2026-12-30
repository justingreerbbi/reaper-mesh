/**
 * Two-board ciphertext and shared-key check, over the hidden channel headers (D77). Runs on a temporary
 * private channel, since Public never has a key, and puts back each board's own settings.
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { EncryptionVault } from '../agents/web/encryption.ts';
import { openBoard } from './hardware-port.ts';
import { addTemporary, temporaryChannel } from './temporary-channel.ts';
import type { Config } from '../packages/agent-core/sync.ts';

const [python, heltecPort, tbeamPort] = process.argv.slice(2);
if (!python || !heltecPort || !tbeamPort || heltecPort === tbeamPort)
  throw new Error('usage: node tools/hardware-encryption-smoke.ts PYTHON HELTEC_PORT TBEAM_PORT');
class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}
const bytesHex = (bytes: Uint8Array) =>
  Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
const opened: Awaited<ReturnType<typeof openBoard>>[] = [];
const originals: Config[] = [];
const changed: number[] = [];
const results: { source: string; destination: string; transport: string; decryption: string }[] =
  [];
async function waitFor(test: () => boolean, timeout = 65000, boards = opened) {
  const until = performance.now() + timeout;
  while (!test()) {
    if (
      performance.now() > until ||
      boards.some(board => board.connection.sync.state === 'disconnected')
    ) {
      throw new Error(
        'encrypted two-board test timed out/disconnected: ' +
          opened
            .map(board => board.connection.error ?? board.connection.radioInfo?.reason)
            .join(', '),
      );
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function save(index: number, config: Config) {
  const board = opened[index];
  const id = board.adapter.configure(config);
  // Only this board, so losing one never stops the other from being put back.
  await waitFor(() => board.connection.commands.status(id).outcome !== 'pending', 10000, [board]);
  assert.equal(board.connection.commands.status(id).outcome, 'committed');
  await waitFor(() => board.connection.sync.state === 'ready', 10000, [board]);
}
function agent() {
  return new EncryptionVault(new MemoryStorage());
}
try {
  opened.push(await openBoard(python, heltecPort));
  opened.push(await openBoard(python, tbeamPort));
  assert.match(opened[0].connection.capabilities?.firmware ?? '', /^heltec-reaper-mesh-v/);
  assert.match(opened[1].connection.capabilities?.firmware ?? '', /^tbeam-reaper-mesh-v/);
  for (const [index, board] of opened.entries()) {
    const config = board.connection.sync.config!;
    originals[index] = config;
    assert.equal(config.region, 'US');
    assert.ok(config.radio);
  }
  const channel = temporaryChannel(originals.map(config => config.radio!));
  for (const [index, board] of opened.entries()) {
    const config = originals[index];
    changed.push(index);
    await save(index, {
      ...config,
      radio: { ...addTemporary(config.radio!, channel), mode: 'mesh', level: 'low' },
    });
    await waitFor(() => board.connection.radioInfo?.reason === 'ready', 10000);
    assert.equal(board.connection.radioInfo?.probe, 1);
  }

  const heltec = agent(),
    tbeam = agent();
  heltec.setPin('1234', '1234');
  const created = heltec.generate(channel.id);
  tbeam.setPin('5678', '5678');
  const bundle = heltec.exportBundle(channel.id);
  tbeam.importBundle(bundle, channel.id);
  assert.equal(created.epoch, 1);
  assert.ok(!JSON.stringify(opened[0].connection.exportJournal()).includes(bundle));

  for (const [index, vault] of [heltec, tbeam].entries()) {
    const { connection } = opened[index];
    connection.setAddresses({ channels: vault.addressKeys(), people: [] });
    await waitFor(() => connection.addressesReady, 10000);
  }
  for (const sourceIndex of [0, 1]) {
    const sender = opened[sourceIndex],
      receiver = opened[1 - sourceIndex];
    const senderVault = sourceIndex === 0 ? heltec : tbeam;
    const receiverVault = sourceIndex === 0 ? tbeam : heltec;
    const recipient = receiver.connection.device!;
    const plaintext = `RME hardware ciphertext ${sourceIndex} ${crypto.randomUUID()}`;
    const envelope = senderVault.encrypt(plaintext, channel.id, sender.connection.device!);
    assert.ok(!new TextDecoder().decode(envelope).includes(plaintext));
    const uploadId = sender.adapter.sendMessagePayload(envelope, 'broadcast', channel.id);
    assert.equal(
      sender.connection.messaging.history.find(entry => entry.id === uploadId)?.text,
      '',
    );
    assert.equal(
      sender.connection.messaging.history.find(entry => entry.id === uploadId)?.payloadHex,
      bytesHex(envelope),
    );
    await waitFor(() =>
      ['transmitted', 'failed', 'rejected', 'unknown'].includes(
        sender.connection.messaging.history.find(entry => entry.id === uploadId)?.state ?? '',
      ),
    );
    const status = sender.connection.messaging.history.find(entry => entry.id === uploadId)!;
    assert.equal(status.state, 'transmitted', status.reason);
    assert.ok(status.messageId);
    await waitFor(() =>
      receiver.connection.inbox.history.some(entry => entry.messageId === status.messageId),
    );
    const received = receiver.connection.inbox.history.find(
      entry => entry.messageId === status.messageId,
    )!;
    assert.equal(received.text, '');
    assert.equal(received.channel, channel.id);
    assert.equal(received.payloadHex, bytesHex(envelope));
    const openedMessage = receiverVault.decrypt(
      envelope,
      channel.id,
      received.origin,
      received.destination ?? 'broadcast',
      `${received.device}:${received.origin}:${received.messageId}`,
    );
    assert.equal(openedMessage.state, 'decrypted');
    assert.equal(openedMessage.text, plaintext);
    const unrelatedAgent = agent();
    unrelatedAgent.setPin('5678', '5678');
    unrelatedAgent.generate(channel.id);
    assert.equal(
      unrelatedAgent.decrypt(
        envelope,
        channel.id,
        received.origin,
        received.destination ?? 'broadcast',
      ).state,
      'key-needed',
    );
    results.push({
      source: sender.connection.device!,
      destination: recipient,
      transport: 'ciphertext delivered on the channel',
      decryption: 'matching key decrypted; unrelated key rejected',
    });
    console.log('Encrypted channel hardware check passed:', results.at(-1));
  }
  await writeFile(
    'build/tbeam-v12/encryption-smoke.json',
    JSON.stringify(
      { time: new Date().toISOString(), results, keysInFirmware: false, relayQualified: false },
      null,
      2,
    ) + '\n',
  );
} finally {
  for (const index of changed.reverse()) {
    try {
      await waitFor(() => opened[index].connection.sync.state === 'ready', 10000, [opened[index]]);
      await save(index, originals[index]);
    } catch (error) {
      process.exitCode = 1;
      console.error(
        'Check this board by hand, and remove the channel QaTemp if it is there:',
        error,
      );
    }
  }
  for (const board of opened) await board.adapter.disconnect();
}
