// Getting the keys that check signatures, over the channel itself (D79).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sodiumPrimitives } from '../../agents/web/private-crypto.ts';
import { ChannelKeys, MAX_CHANNEL_ASKS_PER_HOUR } from '../../packages/agent-core/channel-keys.ts';
import {
  openChannelMessage,
  sealChannelMessage,
} from '../../packages/agent-core/channel-messages.ts';
import type { Content } from '../../packages/protocol/content.ts';
import { bytesToHex, hexToBytes } from '../../packages/protocol/private-message.ts';
import { Air, ALICE, BOB, MALLORY, Person } from './private-people.ts';

const CHANNEL = 77;
const KEY = { key: sodiumPrimitives.random(32), keyId: '0123456789abcdef' };

class Member {
  person: Person;
  keys: ChannelKeys;
  received: Person['received'] = [];
  group: Group;
  constructor(group: Group, node: string) {
    this.group = group;
    this.person = new Person(group.air, node);
    this.keys = this.#start();
  }
  #start() {
    return new ChannelKeys(sodiumPrimitives, this.person.engine, () => this.group.air.now);
  }
  seal(content: Content, sender = this.person.node, by: Person | null = this.person) {
    const sign = by?.engine.signer(by.node);
    return sealChannelMessage(sodiumPrimitives, {
      key: KEY,
      channel: CHANNEL,
      sender,
      content,
      sign,
    });
  }
  open(item: { payloadHex?: string; origin: string }) {
    const opened = openChannelMessage(sodiumPrimitives, {
      envelope: hexToBytes(item.payloadHex!),
      keys: [KEY],
      channel: CHANNEL,
      sender: item.origin,
    });
    return typeof opened === 'string' ? undefined : opened;
  }
  say(text: string) {
    this.group.send(this, this.seal({ kind: 'text', text, writtenAt: this.group.air.now }));
  }
  tick() {
    this.keys.tick({
      device: this.person.node,
      canSend: true,
      send: payload => this.group.send(this, payload),
      received: this.received,
      sent: [],
      forgetReceived: item => {
        this.received = this.received.filter(row => row.messageId !== item.messageId);
      },
      forgetSent: () => {},
      read: item => this.open(item),
      seal: (_, content) => this.seal(content),
    });
  }
  /** What this member's app makes of who wrote the messages it shows. */
  states() {
    const { engine, node } = this.person;
    return this.received.map(item => engine.signature(node, item.origin, this.open(item)?.signed));
  }
}
class Group {
  air = new Air();
  members: Member[] = [];
  log: { from: string; kind: string }[] = [];
  #count = 0;
  join(node: string) {
    const member = new Member(this, node);
    this.members.push(member);
    return member;
  }
  send(from: Member, payload: Uint8Array, origin = from.person.node) {
    const messageId = `c-${++this.#count}`;
    const payloadHex = bytesToHex(payload);
    this.log.push({
      from: from.person.node,
      kind: from.open({ payloadHex, origin })?.content.kind ?? '?',
    });
    for (const member of this.members)
      if (member !== from)
        member.received.push({
          device: member.person.node,
          origin,
          destination: 'broadcast',
          channel: CHANNEL,
          messageId,
          payloadHex,
        });
    return messageId;
  }
  run(ms = 60_000) {
    for (let at = 0; at < ms; at += 1000) {
      this.air.now += 1000;
      for (const member of this.members) member.tick();
    }
  }
}
const kinds = (group: Group) => group.log.map(row => row.kind);

test('the first message of someone new is checked after one question and one answer', () => {
  const group = new Group();
  const [alice, bob, carol] = [ALICE, BOB, MALLORY].map(node => group.join(node));
  alice.say('Hello all');
  assert.deepEqual(bob.states(), ['unknown']);
  group.run();
  // Bob or Carol asked, and the answer served both.
  assert.deepEqual(kinds(group), ['text', 'keyWanted', 'myKey']);
  assert.deepEqual(bob.states(), ['known']);
  assert.deepEqual(carol.states(), ['known']);
  // Key traffic is never left to show as a message.
  assert.equal(bob.received.length, 1);
  alice.say('Second');
  group.run();
  assert.equal(group.log.length, 4, 'nothing more to ask');
});

test('nobody can hand out a key as someone else without holding it', () => {
  const group = new Group();
  const [, bob, mallory] = [ALICE, BOB, MALLORY].map(node => group.join(node));
  const { engine } = mallory.person;
  const lie = (publicKey: string, by: Person | null) =>
    group.send(
      mallory,
      mallory.seal({ kind: 'myKey', publicKey, writtenAt: group.air.now }, ALICE, by),
      ALICE,
    );
  const stranger = new Person(new Air(), ALICE);
  lie(stranger.engine.publicKey(ALICE)!, mallory.person);
  lie(engine.publicKey(MALLORY)!, null);
  bob.tick();
  assert.equal(bob.person.engine.contact(BOB, ALICE).state, 'waiting');
  assert.equal(bob.received.length, 0);
});

test('a different key is only reported, and the one in use stays', () => {
  const group = new Group();
  const [alice, bob, mallory] = [ALICE, BOB, MALLORY].map(node => group.join(node));
  alice.say('Hello');
  group.run();
  const before = bob.person.engine.signature(BOB, ALICE, bob.open(bob.received[0])?.signed);
  assert.equal(before, 'known');
  // Mallory writes as Alice, and answers as her too.
  const text: Content = { kind: 'text', text: 'Come alone', writtenAt: group.air.now };
  group.send(mallory, mallory.seal(text, ALICE), ALICE);
  assert.equal(bob.states().at(-1), 'different');
  const publicKey = mallory.person.engine.publicKey(MALLORY)!;
  bob.tick();
  group.send(mallory, mallory.seal({ kind: 'myKey', publicKey, writtenAt: 0 }, ALICE), ALICE);
  group.run();
  assert.equal(bob.states()[0], 'known');
  assert.equal(bob.states()[1], 'different');
});

test('questions are limited however many strangers write', () => {
  const group = new Group();
  const bob = group.join(BOB);
  const mallory = group.join(MALLORY);
  for (let i = 0; i < 40; i++) {
    const sender = `node-${(i + 1).toString(16).padStart(16, '0')}`;
    const text: Content = { kind: 'text', text: 'Hi', writtenAt: group.air.now };
    group.send(mallory, mallory.seal(text, sender), sender);
  }
  group.run(50 * 60_000);
  const asked = group.log.filter(row => row.from === BOB && row.kind === 'keyWanted').length;
  assert.ok(asked > 0 && asked <= MAX_CHANNEL_ASKS_PER_HOUR);
  assert.equal(bob.received.length, 40);
});

test('the same question again soon after gets no second answer', () => {
  const group = new Group();
  const alice = group.join(ALICE);
  const bob = group.join(BOB);
  const ask = () =>
    group.send(bob, bob.seal({ kind: 'keyWanted', node: ALICE, writtenAt: group.air.now }));
  for (let i = 0; i < 10; i++) {
    ask();
    group.run(10_000);
  }
  assert.equal(group.log.filter(row => row.kind === 'myKey').length, 1);
  assert.equal(alice.received.length, 0);
});
