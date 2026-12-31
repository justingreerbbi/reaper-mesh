import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EncryptionVault } from '../../agents/web/encryption.ts';
import { sodiumPrimitives } from '../../agents/web/private-crypto.ts';
import {
  publicReaction,
  readPublicMessage,
  type Signed,
} from '../../packages/agent-core/channel-messages.ts';
import { PrivateMessages, type Reaction } from '../../packages/agent-core/private-messages.ts';
import {
  canReactTo,
  MAX_REACTING_NODES,
  messageReference,
  REACTION_DELAY_MS,
  REACTION_EXPIRES_MS,
  Reactions,
  type ReactionReading,
  type ReactionTarget,
} from '../../packages/agent-core/reactions.ts';
import { encodeContent, type Content } from '../../packages/protocol/content.ts';
import {
  bytesToHex,
  hexToBytes,
  isPrivateMessage,
  joinBytes,
} from '../../packages/protocol/private-message.ts';
import {
  isOpenReaction,
  openReactionFrame,
  parseOpenReaction,
  REACTIONS,
} from '../../packages/protocol/reaction.ts';
import { ALICE, BOB, MALLORY, TestStore } from './private-people.ts';
import { memoryStore } from './public-key.ts';

const CHANNEL = 77;
const [UP, DOWN, HEART] = [1, 2, 3];
const { hash } = sodiumPrimitives;
const fixture = JSON.parse(
  readFileSync(
    new URL('../../packages/protocol/fixtures/reactions-v1.json', import.meta.url),
    'utf8',
  ),
);

type Item = {
  device: string;
  origin: string;
  destination: string;
  channel: number;
  messageId: string;
  payloadHex?: string;
};
class World {
  now = 1_800_000_000_000;
  people: Phone[] = [];
  /** Every reaction sent, readable by anyone in range. */
  air: { from: string; to: string; channel: number; hex: string }[] = [];
  #count = 0;
  run(ms: number, step = 500) {
    for (let at = 0; at < ms; at += step) {
      this.now += step;
      for (const person of this.people) person.tick();
    }
  }
  /** Puts something on the air as `from`, whoever really sent it. */
  deliver(from: string, to: string, channel: number, payloadHex?: string) {
    const messageId = `0001_${++this.#count}`;
    for (const person of this.people)
      if (person.node !== from && person.heard && ['broadcast', person.node].includes(to))
        person.received.push({
          device: person.node,
          origin: from,
          destination: to,
          channel,
          messageId,
          ...(payloadHex ? { payloadHex } : {}),
        });
    return messageId;
  }
}
class Phone {
  store = new TestStore();
  keys = new EncryptionVault(memoryStore());
  messages: PrivateMessages;
  reactions: Reactions;
  received: Item[] = [];
  /** Messages this person wrote, as their app keeps them. */
  written: (Item & { id: string })[] = [];
  sent: { id: string; device: string; state: string; destination: string }[] = [];
  heard = true;
  canSend = true;
  signs = false;
  /** What becomes of an upload. */
  outcome = 'done';
  world: World;
  node: string;
  constructor(world: World, node: string) {
    this.world = world;
    this.node = node;
    this.messages = new PrivateMessages(sodiumPrimitives, new TestStore(), () => world.now);
    this.messages.prepare(node);
    this.messages.settle(node);
    this.reactions = this.reopen();
    world.people.push(this);
  }
  reopen() {
    return (this.reactions = new Reactions(hash, this.store, () => this.world.now));
  }
  /** Writes a message to a person, a private channel or Public. */
  say(to: string, channel = 0, text = 'hello') {
    const { node } = this;
    const payload =
      to !== 'broadcast'
        ? this.messages.sealNow(node, to, channel, text)
        : channel
          ? this.keys.encrypt(text, channel, node, this.messages.signer(node))
          : undefined;
    const payloadHex = payload && bytesToHex(payload);
    const messageId = this.world.deliver(node, to, channel, payloadHex);
    const item = { device: node, origin: node, destination: to, channel, messageId, payloadHex };
    this.written.push({ ...item, id: messageId });
    return messageId;
  }
  targets(): ReactionTarget[] {
    const target = (item: Item, key: string) => ({ ...item, key, sender: item.origin });
    return [
      ...this.received.map(item => target(item, `in:${item.messageId}`)),
      ...this.written.map(item => target(item, `out:${item.id}`)),
    ];
  }
  target(messageId: string) {
    return this.targets().find(item => item.messageId === messageId)!;
  }
  react(messageId: string, code: number) {
    this.reactions.react(this.node, this.target(messageId), code);
  }
  /** What this person sees on a message: the emoji's number and who chose it. */
  sees(messageId: string) {
    const { key } = this.target(messageId);
    return this.reactions
      .on(this.node, key)
      ?.all.map(row => [row.code, ...row.nodes] as [number, ...string[]]);
  }
  own(messageId: string) {
    return this.reactions.on(this.node, this.target(messageId).key)?.own;
  }
  seal(content: Reaction, destination: string, channel: number) {
    const signer = this.messages.signer(this.node);
    if (destination !== 'broadcast')
      return this.messages.sealNow(this.node, destination, channel, content);
    if (!channel) return publicReaction(this.node, content, this.signs ? signer : undefined);
    return this.keys.encrypt(content, channel, this.node, signer);
  }
  tick() {
    const { world, node } = this;
    this.reactions.tick({
      device: node,
      canSend: this.canSend,
      messages: this.targets(),
      received: this.received,
      read: item => this.read(item as Item),
      seal: (content, destination, channel) => this.seal(content, destination, channel),
      send: (payload, destination, channel) => {
        const hex = bytesToHex(payload);
        const id = `up-${node}-${world.air.length}`;
        world.air.push({ from: node, to: destination, channel, hex });
        const done = destination === 'broadcast' ? 'transmitted' : 'acknowledged';
        const state = this.outcome === 'done' ? done : this.outcome;
        this.sent.push({ id, device: node, state, destination });
        if (this.outcome === 'done') world.deliver(node, destination, channel, hex);
        return id;
      },
      sent: this.sent,
      forgetReceived: item => {
        this.received = this.received.filter(row => row.messageId !== item.messageId);
      },
      forgetSent: id => {
        this.sent = this.sent.filter(row => row.id !== id);
      },
    });
  }
  read(item: Item): ReactionReading {
    if (!item.payloadHex) return 'other';
    if (item.destination !== 'broadcast') {
      const { state, reaction } = this.messages.open({ ...item, payloadHex: item.payloadHex });
      return reaction ? { reaction, genuine: true } : state === 'decrypted' ? 'other' : undefined;
    }
    let opened: { content: { kind: string }; signed?: Signed } | undefined;
    if (!item.channel) opened = readPublicMessage(hexToBytes(item.payloadHex), item.origin);
    else {
      const read = this.keys.decrypt(
        hexToBytes(item.payloadHex),
        item.channel,
        item.origin,
        'broadcast',
        `${item.origin}:${item.messageId}`,
      );
      if (read.state === 'key-needed') return undefined;
      if (read.state === 'control') opened = read;
    }
    if (opened?.content.kind !== 'reaction') return 'other';
    const by = this.messages.signature(this.node, item.origin, opened.signed);
    return {
      reaction: opened.content as Reaction,
      genuine: (!item.channel && !opened.signed) || ['verified', 'known', 'unknown'].includes(by),
    };
  }
}
function meet(...nodes: string[]) {
  const world = new World();
  const people = nodes.map(node => new Phone(world, node));
  for (const a of people)
    for (const b of people) if (a !== b) a.messages.verify(a.node, b.messages.contactCode(b.node));
  const [first, ...others] = people;
  first.keys.generate(CHANNEL);
  for (const other of others) other.keys.importBundle(first.keys.exportBundle(CHANNEL), CHANNEL);
  return { world, people };
}
const SETTLE = REACTION_DELAY_MS + 2000;

test('reactions match the shared vectors', () => {
  assert.deepEqual(
    REACTIONS.map(({ code, emoji, name }) => ({ code, emoji, name })),
    fixture.reactions,
  );
  for (const row of fixture.references)
    assert.equal(messageReference(hash, { key: '', ...row.message }), row.reference, row.note);
  const { content, payload } = fixture.open;
  assert.equal(bytesToHex(openReactionFrame(encodeContent(content))), payload);
  assert.deepEqual(readPublicMessage(hexToBytes(payload), ALICE), { content });
});

test('a reaction reaches everyone who has the message, in each kind of conversation', () => {
  for (const [name, to, channel] of [
    ['direct', BOB, 0],
    ['private channel', 'broadcast', CHANNEL],
    ['Public', 'broadcast', 0],
  ] as const) {
    const { world, people } = meet(ALICE, BOB, MALLORY);
    const [alice, bob, other] = people;
    const id = alice.say(to, channel);
    world.run(1000);
    bob.react(id, HEART);
    world.run(SETTLE);
    assert.deepEqual(alice.sees(id), [[HEART, BOB]], name);
    assert.deepEqual(bob.sees(id), [[HEART, BOB]], name);
    assert.equal(bob.own(id)?.state, 'sent', name);
    if (to === 'broadcast') assert.deepEqual(other.sees(id), [[HEART, BOB]], name);
    // It is never left where a message would be.
    assert.equal(alice.received.length, 0, name);
    assert.equal(bob.sent.length, 0, name);
    assert.equal(world.air.length, 1, name);
  }
});

test('nothing on the air says which reaction it is, or that it is one being taken back', () => {
  for (const [to, channel] of [
    [BOB, 0],
    ['broadcast', CHANNEL],
  ] as const) {
    const { world, people } = meet(ALICE, BOB);
    const [alice, bob] = people;
    const id = alice.say(to, channel);
    for (const code of [HEART, UP, UP]) {
      bob.react(id, code);
      world.run(SETTLE);
    }
    assert.equal(world.air.length, 3);
    assert.equal(alice.sees(id), undefined);
    assert.equal(new Set(world.air.map(row => row.hex.length)).size, 1);
    assert.ok(world.air.every(row => !isOpenReaction(row.hex)));
    if (to === BOB) assert.ok(world.air.every(row => isPrivateMessage(row.hex)));
  }
});

test('changing your mind before it goes costs nothing on the air', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const id = alice.say('broadcast', CHANNEL);
  bob.react(id, UP);
  bob.react(id, HEART);
  world.run(SETTLE);
  assert.equal(world.air.length, 1);
  assert.deepEqual(alice.sees(id), [[HEART, BOB]]);
  // Away from it and back again.
  bob.react(id, DOWN);
  bob.react(id, HEART);
  world.run(SETTLE);
  bob.react(id, HEART);
  bob.react(id, HEART);
  world.run(SETTLE);
  assert.equal(world.air.length, 1);
  const second = alice.say('broadcast', CHANNEL);
  bob.react(second, UP);
  bob.react(second, UP);
  world.run(SETTLE);
  assert.equal(world.air.length, 1);
  assert.equal(bob.sees(second), undefined);
});

test('an older reaction played again changes nothing', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  for (const [to, channel] of [
    [BOB, 0],
    ['broadcast', CHANNEL],
    ['broadcast', 0],
  ] as const) {
    const id = alice.say(to, channel);
    const from = world.air.length;
    bob.react(id, HEART);
    world.run(SETTLE);
    bob.react(id, HEART);
    world.run(SETTLE);
    assert.equal(alice.sees(id), undefined);
    const [first] = world.air.slice(from);
    world.deliver(BOB, to === BOB ? ALICE : to, channel, first.hex);
    world.run(1000);
    assert.equal(alice.sees(id), undefined);
    // On a private channel the copied nonce already shows it, so it is listed as a duplicate.
    assert.equal(alice.received.length, channel ? 1 : 0);
    alice.received = [];
  }
});

test("on a private channel only the person's own signature counts", () => {
  const { world, people } = meet(ALICE, BOB, MALLORY);
  const [alice, , mallory] = people;
  const id = alice.say('broadcast', CHANNEL);
  const content: Content = {
    kind: 'reaction',
    to: messageReference(hash, alice.target(id))!,
    reaction: DOWN,
    writtenAt: world.now,
  };
  // As Bob, unsigned and then signed with the wrong key.
  for (const signer of [undefined, mallory.messages.signer(MALLORY)]) {
    const forged = mallory.keys.encrypt(content, CHANNEL, BOB, signer);
    world.deliver(BOB, 'broadcast', CHANNEL, bytesToHex(forged));
  }
  world.run(1000);
  assert.equal(alice.sees(id), undefined);
  assert.equal(alice.received.length, 0);
});

test('a reaction counts only in the conversation its message is in', () => {
  const { world, people } = meet(ALICE, BOB, MALLORY);
  const [alice, bob, mallory] = people;
  const direct = alice.say(BOB);
  const to = messageReference(hash, alice.target(direct))!;
  const content: Reaction = { kind: 'reaction', to, reaction: DOWN, writtenAt: world.now };
  // Someone else writes to Alice about what she told Bob, and Bob says so where everyone can hear it.
  world.deliver(MALLORY, ALICE, 0, bytesToHex(mallory.seal(content, ALICE, 0)!));
  world.deliver(BOB, 'broadcast', CHANNEL, bytesToHex(bob.seal(content, 'broadcast', CHANNEL)!));
  world.deliver(BOB, 'broadcast', 0, bytesToHex(bob.seal(content, 'broadcast', 0)!));
  world.run(1000);
  assert.equal(alice.sees(direct), undefined);
  // Nor does anyone react to their own message.
  const own = bob.say('broadcast', CHANNEL);
  assert.throws(() => bob.react(own, UP), /can't react/);
  const mine = { ...content, to: messageReference(hash, bob.target(own))! };
  world.deliver(BOB, 'broadcast', CHANNEL, bytesToHex(bob.seal(mine, 'broadcast', CHANNEL)!));
  world.run(1000);
  assert.equal(alice.sees(own), undefined);
});

test('one for a message that is not here, or with a number from a newer app, is dropped', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const id = alice.say('broadcast', CHANNEL);
  const to = messageReference(hash, alice.target(id))!;
  const send = (fields: Partial<Reaction>) =>
    world.deliver(
      BOB,
      'broadcast',
      CHANNEL,
      bytesToHex(
        bob.seal(
          { kind: 'reaction', to, reaction: UP, writtenAt: world.now, ...fields },
          'broadcast',
          CHANNEL,
        )!,
      ),
    );
  send({ to: '00'.repeat(8) });
  send({ reaction: 200 });
  world.run(1000);
  assert.equal(alice.sees(id), undefined);
  assert.equal(alice.received.length, 0);
});

test('Public takes signed and unsigned ones, and drops one with a wrong signature', () => {
  const { world, people } = meet(ALICE, BOB, MALLORY);
  const [alice, bob, mallory] = people;
  const id = alice.say('broadcast');
  bob.signs = true;
  bob.react(id, UP);
  world.run(SETTLE);
  assert.ok(!isOpenReaction(world.air[0].hex));
  assert.deepEqual(alice.sees(id), [[UP, BOB]]);
  const content: Reaction = {
    kind: 'reaction',
    to: messageReference(hash, alice.target(id))!,
    reaction: DOWN,
    writtenAt: world.now + 5000,
  };
  const forged = publicReaction(BOB, content, mallory.messages.signer(MALLORY));
  world.deliver(BOB, 'broadcast', 0, bytesToHex(forged));
  world.run(1000);
  assert.deepEqual(alice.sees(id), [[UP, BOB]]);
});

test('an open reaction is exact, and nothing else can be sent as one', () => {
  const { payload } = fixture.open;
  const bytes = hexToBytes(payload);
  assert.equal(parseOpenReaction(bytes.slice(0, -1)), undefined);
  assert.equal(parseOpenReaction(joinBytes(bytes, new Uint8Array(1))), undefined);
  // Words of the same size.
  const words = openReactionFrame(
    encodeContent({ kind: 'text', text: 'nine char', writtenAt: 1_800_000_000_000 }),
  );
  assert.equal(words.length, bytes.length);
  assert.equal(readPublicMessage(words, ALICE), undefined);
  const { people } = meet(ALICE);
  for (const origin of ['meshtastic-1234', 'meshcore-ab'])
    assert.equal(
      canReactTo(people[0].node, { key: '', sender: origin, channel: 0, messageId: 'mt-1' }),
      false,
    );
});

test('one that cannot go out is given up, and only a person sends it again', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const id = alice.say(BOB);
  bob.canSend = false;
  bob.react(id, UP);
  assert.equal(bob.own(id)?.state, 'waiting');
  world.run(REACTION_EXPIRES_MS + 1000);
  assert.equal(bob.own(id)?.state, 'failed');
  bob.canSend = true;
  world.run(REACTION_EXPIRES_MS);
  assert.equal(world.air.length, 0);
  // The radio takes it this time, and nobody answers.
  bob.outcome = 'failed';
  bob.react(id, UP);
  world.run(SETTLE);
  assert.equal(world.air.length, 1);
  assert.deepEqual(bob.own(id), { code: UP, state: 'failed' });
  bob.outcome = 'done';
  bob.react(id, UP);
  world.run(SETTLE);
  assert.deepEqual(alice.sees(id), [[UP, BOB]]);
  assert.equal(bob.own(id)?.state, 'sent');
});

test('one that never went out can be dropped without sending anything', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const id = alice.say(BOB);
  bob.canSend = false;
  bob.react(id, UP);
  world.run(REACTION_EXPIRES_MS + 1000);
  bob.canSend = true;
  bob.react(id, 0);
  world.run(SETTLE);
  assert.equal(world.air.length, 0);
  assert.equal(bob.own(id), undefined);
});

test('they go out one at a time', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const ids = [1, 2, 3].map(() => alice.say(BOB));
  bob.outcome = 'queued';
  for (const id of ids) bob.react(id, UP);
  world.run(10_000);
  assert.equal(world.air.length, 1);
  bob.sent[0].state = 'acknowledged';
  world.run(1000);
  assert.equal(world.air.length, 2);
});

test('they are kept when the app opens again, and go with their message', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const id = alice.say('broadcast', CHANNEL);
  bob.react(id, HEART);
  world.run(SETTLE);
  alice.reopen();
  assert.deepEqual(alice.sees(id), [[HEART, BOB]]);
  // Behind the app's lock.
  const { key } = alice.target(id);
  alice.store.unlocked = false;
  assert.equal(alice.reactions.on(ALICE, key), undefined);
  alice.store.unlocked = true;
  assert.ok(alice.reactions.on(ALICE, key));
  alice.written = [];
  world.run(1000);
  assert.equal(alice.reactions.on(ALICE, key), undefined);
  assert.deepEqual(JSON.parse(alice.store.sections.get('reactions')!).rows, {});
});

test('damaged data starts again empty, and a full disk loses nothing that was saved', () => {
  const { world, people } = meet(ALICE, BOB);
  const [alice, bob] = people;
  const id = alice.say(BOB);
  bob.store.sections.set('reactions', '{"v":1,"rows":{"x":{"changedAt":"no"}},"uploads":[]}');
  bob.reopen();
  bob.react(id, UP);
  world.run(SETTLE);
  bob.store.full = true;
  assert.throws(() => bob.react(id, HEART), /full/);
  assert.deepEqual(bob.own(id), { code: UP, state: 'sent' });
});

test('made up people on Public cannot fill the app', () => {
  const { world, people } = meet(ALICE);
  const [alice] = people;
  const id = alice.say('broadcast');
  const to = messageReference(hash, alice.target(id))!;
  for (let index = 0; index < 40; index++) {
    const node = `node-${(index + 1).toString(16).padStart(16, '0')}`;
    const content: Reaction = { kind: 'reaction', to, reaction: UP, writtenAt: world.now };
    world.deliver(node, 'broadcast', 0, bytesToHex(publicReaction(node, content)));
  }
  world.run(1000);
  assert.equal(alice.sees(id)![0].length, 1 + MAX_REACTING_NODES);
  assert.equal(alice.received.length, 0);
});
