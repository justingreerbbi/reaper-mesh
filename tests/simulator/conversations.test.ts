import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalNode,
  nodeLabel,
  shortNode,
  conversationKey,
  conversations,
  threadMessages,
  ConversationDrafts,
  deliveryLabel,
  deliveryOf,
  distinctLabel,
  otherKeySenders,
  privacyText,
} from '../../agents/web/conversations.ts';
const out = {
  id: 'x:1',
  device: 'device-A',
  destination: 'node-0000000000000002',
  channel: 0,
  text: 'hello',
  state: 'unknown',
};
const incoming = {
  device: 'device-A',
  origin: 'node-0000000000000002',
  destination: 'device-A',
  channel: 0,
  text: 'reply',
  messageId: 'remote-1',
};
test('conversation projection isolates device, channel and recipient with canonical Heltec identities', () => {
  assert.equal(canonicalNode('heltec-34b7da622d34'), 'node-000034b7da622d34');
  assert.equal(
    conversationKey('heltec-34b7da622d34', 1),
    conversationKey('node-000034b7da622d34', 1),
  );
  const rows = threadMessages(
    'device-A',
    out.destination,
    0,
    [out, { ...out, device: 'device-B' }, { ...out, channel: 1 }],
    [incoming, { ...incoming, origin: 'other' }, { ...incoming, device: 'device-B' }],
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].text, 'reply');
  assert.equal(rows[1].status, 'Unknown · not resent');
  assert.equal(threadMessages(undefined, out.destination, 0, [out], [incoming]).length, 0);
});
test('channel activity does not invent the missing RF destination and discovered peers stay messageable without position', () => {
  const publicMessage = { ...incoming, destination: 'broadcast' };
  const rows = conversations(
    'device-A',
    [{ id: 0, name: 'Public' }],
    [{ node: out.destination, name: 'Field unit' }],
    [out],
    [publicMessage],
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[1].name, 'Field unit');
  assert.equal(
    threadMessages('device-A', 'broadcast', 0, [], [publicMessage])[0].status,
    'Received on this channel',
  );
  assert.equal(deliveryLabel({ ...out, state: 'acknowledged' }), 'Reached their radio');
  assert.ok(!deliveryLabel({ ...out, state: 'acknowledged' }).includes('read'));
});
test('broadcast and direct traffic stay in separate threads while every configured channel is listed', () => {
  const broadcast = {
    ...incoming,
    destination: 'broadcast',
    text: 'public from peer',
    messageId: 'public-1',
  };
  const direct = { ...incoming, text: 'private route from peer', messageId: 'direct-1' };
  const rows = conversations(
    'device-A',
    [
      { id: 0, name: 'Public' },
      { id: 1, name: 'Camp' },
      { id: 0x9c41e2a7, name: 'Ops' },
    ],
    [{ node: out.destination, name: 'Field unit' }],
    [],
    [broadcast, direct],
  );
  assert.deepEqual(
    rows.filter(row => row.kind === 'channel').map(row => [row.name, row.channel]),
    [
      ['Public', 0],
      ['Camp', 1],
      ['Ops', 0x9c41e2a7],
    ],
  );
  const publicThread = threadMessages('device-A', 'broadcast', 0, [], [broadcast, direct]);
  const directThread = threadMessages('device-A', incoming.origin, 0, [], [broadcast, direct]);
  assert.deepEqual(
    publicThread.map(message => message.text),
    ['public from peer'],
  );
  assert.deepEqual(
    directThread.map(message => message.text),
    ['private route from peer'],
  );
});
test('drafts remain isolated, bounded and removable after successful upload', () => {
  const drafts = new ConversationDrafts();
  drafts.save('usb:A:0:peer', 'A');
  drafts.save('usb:B:0:peer', 'B');
  assert.equal(drafts.get('usb:A:0:peer'), 'A');
  drafts.save('usb:A:0:peer', '');
  assert.equal(drafts.get('usb:A:0:peer'), '');
  for (let i = 0; i < 65; i++) drafts.save('draft' + i, 'text');
  assert.equal(drafts.get('draft0'), '');
  assert.equal(drafts.get('draft64'), 'text');
});

test('undiscovered senders are named by short ID, never by the legacy heltec- prefix', () => {
  // Older firmware reported any 48-bit node as heltec-…, whatever the board.
  assert.equal(shortNode('heltec-16de9ef217e2'), '17E2');
  assert.equal(shortNode('node-000016de9ef217e2'), '17E2');
  assert.equal(nodeLabel(undefined, 'heltec-16de9ef217e2'), 'Radio 17E2');
  assert.equal(nodeLabel('SENSECAP', 'heltec-16de9ef217e2'), 'SENSECAP');
  assert.equal(shortNode('broadcast'), 'broadcast');
});

test('a thread and its preview follow the order messages were first seen in', () => {
  const later = { ...incoming, messageId: 'remote-2', text: 'after' };
  const seen = ['remote-1', 'x:1', 'remote-2'];
  const order = (m: { received?: { messageId: string }; entry?: { id: string } }) => {
    const at = seen.indexOf(m.received?.messageId ?? m.entry!.id);
    return at < 0 ? undefined : at;
  };
  const thread = threadMessages('device-A', out.destination, 0, [out], [incoming, later], order);
  assert.deepEqual(
    thread.map(m => m.text),
    ['reply', 'hello', 'after'],
  );
  const [, row] = conversations(
    'device-A',
    [{ id: 0, name: 'Public' }],
    [],
    [out],
    [incoming, later],
    order,
  );
  assert.match(row.preview, /after/);
});

test('nodes that show the same name also show their IDs, whatever the name hides', () => {
  const peers = [
    { node: 'node-0000000000000001', name: 'Alpha 1' },
    { node: 'node-0000000000000002', name: 'Alpha\u200b 1' },
    { node: 'node-0000000000000003', name: 'Bravo' },
  ];
  assert.equal(nodeLabel(peers[1].name, peers[1].node), 'Alpha 1');
  assert.notEqual(
    distinctLabel(peers[0].name, peers[0].node, peers),
    distinctLabel(peers[1].name, peers[1].node, peers),
  );
  assert.ok(distinctLabel('Alpha 1', peers[0].node, peers).includes(shortNode(peers[0].node)));
  assert.equal(distinctLabel('Bravo', peers[2].node, peers), 'Bravo');
  assert.equal(nodeLabel('\u202e\u200b', peers[2].node), `Radio ${shortNode(peers[2].node)}`);
});

test('a conversation says who can read it', () => {
  const open = { self: false, hasKey: false };
  assert.equal(privacyText({ ...open, hasKey: true, team: 'Ridge' }), 'Encrypted');
  assert.match(privacyText({ ...open, team: 'Ridge' }), /[Nn]o key in this browser/);
  assert.equal(privacyText({ ...open, self: true }), 'This radio');
});
test('someone using a different key is named until their messages open again', () => {
  const from = (origin: string, encryptionState?: string, channel = 0) => ({
    ...incoming,
    origin,
    channel,
    encryptionState,
    destination: 'broadcast',
  });
  const other = 'node-0000000000000003';
  const rows = [from(other, 'key-needed'), from(incoming.origin, 'decrypted'), from(other)];
  assert.deepEqual(otherKeySenders(rows, 0), [other]);
  assert.deepEqual(otherKeySenders(rows, 1), []);
  assert.deepEqual(otherKeySenders([...rows, from(other, 'decrypted')], 0), []);
});
test('an unconfirmed direct message looks different from a sent broadcast, and can go again', () => {
  const direct = deliveryOf({ ...out, state: 'transmitted' }),
    broadcast = deliveryOf({ ...out, destination: 'broadcast', state: 'transmitted' });
  assert.notEqual(direct.icon, broadcast.icon);
  assert.equal(direct.again, true);
  assert.equal(broadcast.again, undefined);
  assert.equal(deliveryOf({ ...out, state: 'acknowledged' }).again, undefined);
});

test('a repeater is never offered as a conversation, and an old one with it stays readable', () => {
  const ridge = 'node-0000000000000009';
  const silent = (node: string) => node === ridge;
  const heard = [
    { node: out.destination, name: 'Field unit' },
    { node: ridge, name: 'Ridge' },
  ];
  const list = (history: (typeof out)[]) =>
    conversations(
      'device-A',
      [{ id: 0, name: 'Public' }],
      heard,
      history,
      [],
      undefined,
      silent,
    ).map(row => row.name);
  assert.deepEqual(list([]), ['Public', 'Field unit']);
  assert.ok(list([{ ...out, destination: ridge }]).includes('Ridge'));
});
