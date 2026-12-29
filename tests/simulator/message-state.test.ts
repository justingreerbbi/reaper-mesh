import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENCRYPTED_HEADER_BYTES,
  ENCRYPTED_MAGIC,
  ENCRYPTED_OFFSETS,
  ENCRYPTED_SUITE_XCHACHA20_POLY1305,
  ENCRYPTED_TAG_BYTES,
} from '../../packages/protocol/encrypted-message.ts';
import {
  channelIdentities,
  hasEncryptedTraffic,
  MessageState,
  MESSAGE_UI_KEY,
  receivedKey,
  sentKey,
  messageScope,
} from '../../agents/web/message-state.ts';
import { threadMessages, conversationKey } from '../../agents/web/conversations.ts';
function store() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    data,
  };
}
const first = {
  device: 'device-A',
  origin: 'node-0000000000000002',
  destination: 'device-A',
  channel: 0,
  messageId: 'remote-1',
  text: 'hello',
};
const second = { ...first, messageId: 'remote-2', text: 'new' };
test('baseline history is read, unique new messages are unread once, and reload keeps read state', () => {
  const memory = store(),
    state = new MessageState(memory);
  state.observe([{ source: 'usb', messages: [first] }]);
  assert.equal(state.unread('usb', [first]).length, 0);
  state.observe([{ source: 'usb', messages: [first, second] }]);
  state.observe([{ source: 'usb', messages: [second] }]);
  assert.equal(state.unread('usb', [first, second, second]).length, 1);
  const restored = new MessageState(memory);
  restored.observe([{ source: 'usb', messages: [first, second] }]);
  assert.equal(restored.unread('usb', [first, second]).length, 1);
  restored.observe([{ source: 'usb', messages: [second] }], {
    source: 'usb',
    device: first.device,
    destination: first.origin,
    channel: 0,
  });
  assert.equal(new MessageState(memory).unread('usb', [second]).length, 0);
});
test('only attended matching device/source/channel conversations mark arrivals read', () => {
  const state = new MessageState(store());
  state.observe([]);
  const active = { source: 'usb', device: 'device-A', destination: first.origin, channel: 0 };
  const other = { ...first, device: 'device-B' },
    otherChannel = { ...second, channel: 1 };
  state.observe(
    [
      { source: 'usb', messages: [first, other, otherChannel] },
      { source: 'demo', messages: [first] },
    ],
    active,
  );
  assert.equal(state.unread('usb', [first]).length, 0);
  assert.equal(state.unread('usb', [other, otherChannel]).length, 2);
  assert.equal(state.unread('demo', [first]).length, 1);
});
test('deleting received history suppresses reconnect/reload duplicates and clears unread without changing core input', () => {
  const memory = store(),
    state = new MessageState(memory);
  state.observe([]);
  state.observe([{ source: 'usb', messages: [first] }]);
  const key = receivedKey('usb', first);
  state.remove([key]);
  const restored = new MessageState(memory);
  restored.observe([{ source: 'usb', messages: [first] }]);
  assert.equal(restored.deleted(key), true);
  assert.equal(restored.unread('usb', [first]).length, 0);
  assert.equal(first.text, 'hello');
  assert.equal(restored.deleted(receivedKey('usb', { ...first, device: 'device-B' })), false);
  assert.equal(restored.deleted(sentKey('usb', first.device, 'remote-1')), false);
});
test('conversation deletion uses a fixed snapshot: a new arrival survives and makes the thread available', () => {
  const state = new MessageState(store());
  state.observe([]);
  const snapshot = [receivedKey('usb', first)],
    scope = messageScope('usb', first.device),
    key = conversationKey(first.origin, 0);
  state.observe([{ source: 'usb', messages: [first, second] }]);
  state.remove(snapshot, { scope, key });
  assert.equal(state.hidden(scope, key), true);
  const visible = [first, second].filter(m => !state.deleted(receivedKey('usb', m)));
  assert.equal(threadMessages(first.device, first.origin, 0, [], visible).length, 1);
  assert.equal(state.unread('usb', visible).length, 1);
  state.reopen(scope, key);
  assert.equal(state.hidden(scope, key), false);
  assert.equal(state.deleted(snapshot[0]), true);
});
test('storage failure/read-only history fails deletion closed and preserves malformed saved metadata', () => {
  const memory = store(),
    state = new MessageState(memory);
  state.observe([{ source: 'usb', messages: [first] }]);
  memory.setItem = () => {
    throw Error('quota');
  };
  assert.throws(() => state.remove([receivedKey('usb', first)]), /quota/);
  assert.equal(state.deleted(receivedKey('usb', first)), false);
  const readOnly = new MessageState(store(), () => false);
  assert.throws(() => readOnly.remove(['x']), /own/);
  const bad = store();
  bad.setItem(MESSAGE_UI_KEY, 'broken');
  assert.throws(() => new MessageState(bad));
  assert.equal(bad.getItem(MESSAGE_UI_KEY), 'broken');
});
test('a saved empty baseline recognizes messages first recovered after a reload as new', () => {
  const memory = store();
  new MessageState(memory).observe([]);
  const restored = new MessageState(memory);
  restored.observe([{ source: 'usb', messages: [first] }]);
  assert.equal(restored.unread('usb', [first]).length, 1);
});
test('a full record makes room from messages no longer held, deletions last', () => {
  const memory = store();
  memory.setItem(
    MESSAGE_UI_KEY,
    JSON.stringify({
      version: 1,
      records: [
        [receivedKey('usb', first), false, false],
        ...Array.from({ length: 1000 }, (_, n) => ['deleted' + n, true, true]),
        ...Array.from({ length: 3095 }, (_, n) => ['read' + n, true, false]),
      ],
      hidden: [],
    }),
  );
  const state = new MessageState(memory);
  // The next message still gets its unread badge, and the oldest one still held keeps its own.
  state.observe([{ source: 'usb', messages: [first, second] }]);
  assert.equal(state.unread('usb', [first, second]).length, 2);
  // Deleting still works, and reading made the room, so no deletion was forgotten.
  state.remove([receivedKey('usb', second)]);
  assert.equal(state.deleted(receivedKey('usb', second)), true);
  assert.equal(state.deleted('deleted0'), true);
  assert.ok(JSON.parse(memory.getItem(MESSAGE_UI_KEY)!).records.length < 4096);
  assert.equal(new MessageState(memory).deleted('deleted999'), true);

  // Nothing but deletions: only then do the oldest of them go.
  memory.setItem(
    MESSAGE_UI_KEY,
    JSON.stringify({
      version: 1,
      records: Array.from({ length: 4096 }, (_, n) => ['deleted' + n, true, true]),
      hidden: [],
    }),
  );
  const deletions = new MessageState(memory);
  deletions.remove([receivedKey('usb', first)]);
  assert.equal(deletions.deleted(receivedKey('usb', first)), true);
  assert.equal(deletions.deleted('deleted4095'), true);
  assert.equal(deletions.deleted('deleted0'), false);
});
test('messages keep the order they were first seen in, across reloads and clock changes', () => {
  const memory = store();
  let now = 5000;
  const state = new MessageState(
    memory,
    () => true,
    () => now,
  );
  const out = {
    id: 'agent:1',
    device: first.device,
    destination: 'broadcast',
    channel: 0,
    text: 'out',
    state: 'receiving',
  };
  state.observe([{ source: 'usb', messages: [] }]);
  state.observe([{ source: 'usb', messages: [first] }]);
  now = 1000; // The computer's clock was set back.
  state.observeSent('usb', first.device, [out]);
  state.observe([{ source: 'usb', messages: [first, second] }]);
  const keys = [
    receivedKey('usb', first),
    sentKey('usb', first.device, 'agent:1'),
    receivedKey('usb', second),
  ];
  for (const each of [state, new MessageState(memory)]) {
    const ranks = keys.map(key => each.rank(key)!);
    assert.deepEqual(
      ranks,
      [...ranks].sort((a, b) => a - b),
    );
  }
  assert.equal(state.rank('unknown'), undefined);
});
test('message times record first sight, survive reload, and are never invented', () => {
  const memory = store();
  let now = 1000;
  const clock = () => now;
  const state = new MessageState(memory, () => true, clock);
  state.observe([{ source: 'usb', messages: [first] }]); // first install: baseline, no time
  now = 2000;
  state.observe([{ source: 'usb', messages: [first, second] }]);
  assert.equal(state.time(receivedKey('usb', first)), undefined);
  assert.equal(state.time(receivedKey('usb', second)), 2000);
  const outgoing = {
    id: 'agent:1',
    device: first.device,
    destination: 'broadcast',
    channel: 0,
    text: 'out',
    state: 'receiving',
  };
  now = 3000;
  state.observeSent('usb', first.device, [
    outgoing,
    { ...outgoing, id: 'agent:2', state: 'acknowledged' },
  ]);
  now = 4000;
  state.observeSent('usb', first.device, [{ ...outgoing, state: 'acknowledged' }]);
  assert.equal(state.time(sentKey('usb', first.device, 'agent:1')), 3000);
  assert.equal(state.time(sentKey('usb', first.device, 'agent:2')), undefined);
  const restored = new MessageState(memory);
  assert.equal(restored.time(receivedKey('usb', second)), 2000);
  assert.equal(restored.time(sentKey('usb', first.device, 'agent:1')), 3000);
  // Records saved before times existed still load.
  const legacy = store();
  legacy.setItem(
    MESSAGE_UI_KEY,
    JSON.stringify({ version: 1, records: [[receivedKey('usb', first), true, false]], hidden: [] }),
  );
  assert.equal(new MessageState(legacy).time(receivedKey('usb', first)), undefined);
  legacy.setItem(
    MESSAGE_UI_KEY,
    JSON.stringify({
      version: 1,
      records: [[receivedKey('usb', first), true, false, -1]],
      hidden: [],
    }),
  );
  assert.throws(() => new MessageState(legacy), /Invalid message UI entry/);
});
test('deleting a channel covers its direct messages and leaves other channels alone', () => {
  const team = 0x9c41e2a7,
    device = first.device;
  const outgoing = [
    { id: 'team-1', device, destination: 'broadcast', channel: team, text: 'a', state: 'queued' },
    { id: 'public-1', device, destination: 'broadcast', channel: 0, text: 'b', state: 'queued' },
    {
      id: 'other-1',
      device: 'device-B',
      destination: 'x',
      channel: team,
      text: 'c',
      state: 'failed',
    },
  ];
  const incoming = [
    { ...first, channel: team, messageId: 'broadcast' },
    { ...first, channel: team, messageId: 'direct', destination: device },
    { ...first, channel: 0, messageId: 'public' },
  ];
  const found = channelIdentities('usb', device, team, outgoing, incoming);
  assert.deepEqual(found.outgoing, ['team-1']);
  assert.equal(found.uploading, false);
  assert.deepEqual(found.keys, [
    receivedKey('usb', incoming[0]),
    receivedKey('usb', incoming[1]),
    sentKey('usb', device, 'team-1'),
  ]);
  assert.equal(
    channelIdentities('usb', device, team, [{ ...outgoing[0], state: 'receiving' }], []).uploading,
    true,
  );
});

test('only a real envelope shows that a channel is encrypted', () => {
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
  const envelope = (channel: number) => {
    const bytes = new Uint8Array(ENCRYPTED_HEADER_BYTES + ENCRYPTED_TAG_BYTES + 4).fill(1);
    bytes.set(ENCRYPTED_MAGIC);
    bytes[ENCRYPTED_OFFSETS.suite] = ENCRYPTED_SUITE_XCHACHA20_POLY1305;
    new DataView(bytes.buffer).setUint32(ENCRYPTED_OFFSETS.channel, channel, true);
    return hex(bytes);
  };
  assert.equal(hasEncryptedTraffic([], 5), false);
  // Bytes firmware carried without understanding them, as it has since v0.9.0.
  assert.equal(hasEncryptedTraffic([{ channel: 5, payloadHex: 'ff00ff00' }], 5), false);
  assert.equal(
    hasEncryptedTraffic([{ channel: 5, payloadHex: envelope(5).slice(0, 40) }], 5),
    false,
  );
  assert.equal(hasEncryptedTraffic([{ channel: 5 }], 5), false);
  assert.equal(hasEncryptedTraffic([{ channel: 5, payloadHex: envelope(5) }], 5), true);
  // Traffic on another channel, or an envelope naming one, says nothing about this channel.
  assert.equal(hasEncryptedTraffic([{ channel: 6, payloadHex: envelope(6) }], 5), false);
  assert.equal(hasEncryptedTraffic([{ channel: 5, payloadHex: envelope(6) }], 5), false);
  // One envelope among unknown payloads still counts.
  assert.equal(
    hasEncryptedTraffic(
      [
        { channel: 5, payloadHex: 'ff00ff00' },
        { channel: 5, payloadHex: envelope(5) },
      ],
      5,
    ),
    true,
  );
});
