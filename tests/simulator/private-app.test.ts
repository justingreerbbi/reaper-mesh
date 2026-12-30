import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { AppAccess } from '../../agents/web/app-access.ts';
import { conversations, deliveryOf, threadMessages } from '../../agents/web/conversations.ts';
import { EncryptionVault } from '../../agents/web/encryption.ts';
import { alertFor } from '../../agents/web/notifications.ts';
import { PrivateVault, sodiumPrimitives } from '../../agents/web/private-crypto.ts';
import { PrivateMessages } from '../../packages/agent-core/private-messages.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { FieldDevice, FIELD_DEVICE_ID as ME } from '../../packages/simulator/field-device.ts';
import { PrivatePeers } from '../../packages/simulator/private-peers.ts';
import { keyFrame } from '../../packages/protocol/private-message.ts';
import { memoryStore } from './public-key.ts';

const ALPHA = 'node-00000000bb01e7f2';
const RIDGE = 'node-00000000bb03c05d';
const vaultStore = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

/** The portal's engine on a simulated radio, over the real link and codec. */
async function portal(options: { now?: () => number } = {}) {
  const device = new FieldDevice({ pace: 0, scenario: false });
  const people = new PrivatePeers(device, sodiumPrimitives);
  const adapter = new SerialAdapter();
  const { connection } = adapter;
  const engine = new PrivateMessages(
    sodiumPrimitives,
    new PrivateVault(vaultStore()),
    options.now ?? Date.now,
  );
  const until = async (done: () => boolean, ticks = true) => {
    for (let i = 0; i < 1600 && !done(); i++) {
      if (ticks && connection.device) {
        engine.tick({
          device: connection.device,
          canSend:
            connection.sync.state === 'ready' &&
            !connection.messageBlockReason &&
            !connection.messaging.sendBlockReason,
          send: (payload, to, channel) => adapter.sendMessagePayload(payload, to, channel),
          received: connection.inbox.history,
          sent: connection.messaging.history,
          forgetReceived: item =>
            connection.forgetReceived(item.device, item.origin, item.messageId),
          forgetSent: id => connection.forgetMessage(id),
        });
        people.tick();
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.ok(done());
  };
  await adapter.connect(device.createPort(), 'link-1');
  await until(() => connection.sync.state === 'ready', false);
  engine.prepare(ME);
  engine.settle(ME);
  return { device, people, adapter, connection, engine, until };
}

test('the portal swaps keys and messages with another person over a simulated radio', async () => {
  const { people, adapter, connection, engine, until } = await portal();
  engine.send(ME, ALPHA, 0, 'North gate at nine');
  await until(() => people.read(ALPHA).length === 1);
  assert.equal(people.read(ALPHA)[0].text, 'North gate at nine');
  people.say(ALPHA, 'On my way');
  await until(() => connection.inbox.history.some(m => engine.open(m).state === 'decrypted'));
  await until(() => connection.messaging.history.some(m => engine.sentText(m.id)?.result));
  // Everything that went to one node was private, and none of the key traffic is left.
  const sent = connection.messaging.history.filter(m => m.destination !== 'broadcast');
  assert.ok(sent.every(m => m.payloadHex?.startsWith('524d4503') && !m.text));
  await adapter.disconnect();
});

test('no send path puts an open direct message on the radio', async () => {
  const { adapter } = await portal();
  assert.throws(() => adapter.sendMessage('hello', ALPHA, 0), /must be private/);
  const bytes = new TextEncoder().encode('hello');
  assert.throws(() => adapter.sendMessagePayload(bytes, ALPHA, 0), /must be private/);
  const vault = new EncryptionVault(memoryStore());
  vault.generate(5);
  assert.throws(
    () => adapter.sendMessagePayload(vault.encrypt('hello', 5, ME, ALPHA), ALPHA, 5),
    /must be private/,
  );
  const key = keyFrame('keyRequest', 'ab'.repeat(32));
  assert.throws(() => adapter.sendMessagePayload(key, 'broadcast', 0), /direct/);
  await adapter.disconnect();
  // The way past it is for the hardware test tools, so nothing in an app may name it.
  const root = new URL('../../agents/', import.meta.url);
  const names = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    name => /\.(ts|js|html|rs)$/.test(name) && !/node_modules|dist|target/.test(name),
  );
  assert.ok(names.includes('web/outgoing.ts'));
  for (const name of names)
    assert.ok(!readFileSync(new URL(name, root), 'utf8').includes('sendOpenForTest'), name);
});

test('a radio with no app never gets the message, and it can be cancelled', async () => {
  const { device, adapter, connection, engine, until } = await portal();
  const heard: string[] = [];
  const deliver = device.onDirect!;
  device.onDirect = (to, channel, hex) => {
    heard.push(hex);
    deliver(to, channel, hex);
  };
  const id = engine.send(ME, RIDGE, 0, 'Anyone there?');
  await until(() => heard.length === 1 && !connection.messaging.history.length);
  assert.equal(heard[0].length, 74, 'only the key request went out');
  assert.equal(engine.waiting(ME).length, 1);
  engine.cancel(id);
  assert.equal(engine.waiting(ME).length, 0);
  await adapter.disconnect();
});

test('private keys follow the PIN with the app, both ways, and survive an older version', () => {
  const store = vaultStore();
  const open = () => {
    const keys = new EncryptionVault(store);
    const vault = new PrivateVault(store);
    return { keys, vault, access: new AppAccess(keys, store, Date.now, vault) };
  };
  open().vault.write('keys', { a: 1 });
  open().access.unlock('1234', '1234');
  let app = open();
  assert.ok(!app.vault.unlocked);
  app.access.unlock('1234');
  assert.deepEqual(app.vault.read('keys'), { a: 1 });
  app.access.lock();
  assert.ok(!app.vault.unlocked);
  assert.throws(() => app.access.unlock('9999'));
  assert.ok(!app.vault.unlocked);
  // An earlier version, which doesn't know these keys, takes the PIN off and sets another.
  const older = new AppAccess(new EncryptionVault(store), store);
  older.removeProtection('1234');
  older.unlock('5678', '5678');
  app = open();
  app.access.unlock('5678');
  assert.equal(app.vault.needs, 'pin');
  assert.equal(app.access.recoverPrivate('0000', '5678'), false);
  assert.equal(app.access.recoverPrivate('1234', '5678'), true);
  assert.deepEqual(app.vault.read('keys'), { a: 1 });
  app = open();
  app.access.unlock('5678');
  assert.deepEqual(app.vault.read('keys'), { a: 1 });
  app.access.removeProtection('5678');
  assert.deepEqual(open().vault.read('keys'), { a: 1 });
});

test('a sent private message says how far it got, and never more than is known', () => {
  const m = {
    id: 'a:1',
    device: ME,
    destination: ALPHA,
    channel: 0,
    text: 'Hi',
    state: 'acknowledged',
  };
  assert.deepEqual(deliveryOf(m), { icon: 'sent', tone: 'good', label: 'Reached their radio' });
  assert.equal(deliveryOf({ ...m, result: 'delivered' }, 'Sam').label, 'Delivered');
  const unread = deliveryOf({ ...m, result: 'unreadable' }, 'Sam');
  assert.equal(unread.label, "Sam's app couldn't read this");
  assert.equal(unread.again, true);
  const waiting = { ...m, state: 'waiting' };
  assert.equal(deliveryOf({ ...waiting, waiting: 'key' }, 'Sam').label, "Waiting for Sam's key");
  assert.equal(
    deliveryOf({ ...waiting, waiting: 'held' }, 'Sam').label,
    "Not sent. Sam's key changed after you wrote this.",
  );
});

test('an open direct message says so in the list and in notifications', () => {
  const m = {
    device: ME,
    origin: ALPHA,
    destination: ME,
    channel: 0,
    messageId: 'm1',
    text: 'Hello',
    privacy: 'open' as const,
  };
  const [row] = conversations(ME, [], [], [], [m]);
  assert.equal(row.preview, 'Not private: Hello');
  const [plain] = conversations(ME, [], [], [], [{ ...m, privacy: 'private' }]);
  assert.equal(plain.preview, 'Hello');
  const context = { channels: [], nodes: [{ node: ALPHA, name: 'Alpha 1' }] };
  assert.equal(alertFor(m, context, 'full')?.body, 'Not private: Hello');
  assert.equal(alertFor(m, context, 'sender')?.body, 'New message, not private');
  assert.equal(alertFor({ ...m, privacy: 'private' }, context, 'sender')?.body, 'New message');
  assert.equal(threadMessages(ME, ALPHA, 0, [], [m]).length, 1);
});
