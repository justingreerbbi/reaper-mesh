import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EncryptionVault } from '../../agents/web/encryption.ts';
import { withPlaces } from '../../agents/web/location-words.ts';
import {
  KEEP_MS,
  LONG_RANGE_GAP_MS,
  PrivateLocations,
  REPEAT_MS,
  type LocationFix,
  type LocationTarget,
} from '../../packages/agent-core/private-location.ts';
import { PrivateMessages } from '../../packages/agent-core/private-messages.ts';
import {
  decodeLocation,
  encodeLocation,
  roundPoint,
  type SharedLocation,
} from '../../packages/protocol/private-location.ts';
import {
  bytesToHex,
  hexToBytes,
  isPrivateMessage,
} from '../../packages/protocol/private-message.ts';
import { sodiumPrimitives } from '../../agents/web/private-crypto.ts';
import { ALICE, BOB, MALLORY, TestStore } from './private-people.ts';
import { memoryStore } from './public-key.ts';

const CHANNEL = 77;
const HOME = { latitude: 39.739235, longitude: -104.99025 };
const north = (at: typeof HOME, meters: number) => ({
  ...at,
  latitude: at.latitude + meters / 111_320,
});
const near = (a: { latitude: number; longitude: number }, b: typeof HOME) =>
  Math.abs(a.latitude - b.latitude) < 1e-6 && Math.abs(a.longitude - b.longitude) < 1e-6;

type Item = {
  device: string;
  origin: string;
  destination: string;
  channel: number;
  messageId: string;
  payloadHex: string;
};
class World {
  now = 1_800_000_000_000;
  people: Phone[] = [];
  /** Everything sent, readable by anyone in range. */
  air: { from: string; to: string; channel: number; hex: string }[] = [];
  run(ms: number, step = 10_000) {
    for (let at = 0; at < ms; at += step) {
      this.now += step;
      for (const person of this.people) person.tick();
    }
  }
}
class Phone {
  store = new TestStore();
  keys = new EncryptionVault(memoryStore());
  messages: PrivateMessages;
  locations: PrivateLocations;
  received: Item[] = [];
  sent: { id: string; device: string; state: string; destination: string }[] = [];
  at: Partial<LocationFix> | undefined;
  heard = true;
  canSend = true;
  world: World;
  node: string;
  constructor(world: World, node: string) {
    this.world = world;
    this.node = node;
    this.messages = new PrivateMessages(sodiumPrimitives, new TestStore(), () => world.now);
    this.messages.prepare(node);
    this.messages.settle(node);
    this.locations = this.reopen();
    world.people.push(this);
  }
  reopen() {
    return (this.locations = new PrivateLocations(this.store, () => this.world.now));
  }
  knows(other: Phone) {
    this.messages.verify(this.node, other.messages.contactCode(other.node));
  }
  tick() {
    const { world, node } = this;
    this.locations.tick({
      device: node,
      canSend: this.canSend,
      fix: this.at && { ...HOME, at: world.now, accuracy: 8, ...this.at },
      gapMs: LONG_RANGE_GAP_MS,
      seal: (text, target) =>
        target.kind === 'person'
          ? this.messages.sealNow(node, target.node, 0, text)
          : this.keys.hasKey(target.channel)
            ? this.keys.encrypt(text, target.channel, node, this.messages.signer(node))
            : undefined,
      send: (payload, destination, channel) => {
        const hex = bytesToHex(payload);
        const id = `${node}-${world.air.length}`;
        world.air.push({ from: node, to: destination, channel, hex });
        this.sent.push({ id, device: node, state: 'transmitted', destination });
        if (destination !== 'broadcast') this.sent.at(-1)!.state = 'acknowledged';
        for (const person of world.people)
          if (person !== this && person.heard && ['broadcast', person.node].includes(destination))
            person.hear(node, destination, channel, hex, id);
        return id;
      },
      received: this.received,
      read: item => this.read(item as Item),
      genuine: item => this.genuine(item as Item),
      sent: this.sent,
      forgetReceived: item => {
        this.received = this.received.filter(row => row.messageId !== item.messageId);
      },
      forgetSent: id => {
        this.sent = this.sent.filter(row => row.id !== id);
      },
    });
  }
  hear(origin: string, destination: string, channel: number, payloadHex: string, id: string) {
    this.received.push({
      device: this.node,
      origin,
      destination,
      channel,
      messageId: id,
      payloadHex,
    });
  }
  genuine(item: Item) {
    if (isPrivateMessage(item.payloadHex)) return true;
    const opened = this.#open(item);
    const signed = 'signed' in opened ? opened.signed : undefined;
    const state = this.messages.signature(this.node, item.origin, signed);
    return ['verified', 'known', 'unknown'].includes(state);
  }
  #open(item: Item) {
    return this.keys.decrypt(
      hexToBytes(item.payloadHex),
      item.channel,
      item.origin,
      item.destination,
      `${item.origin}:${item.messageId}`,
    );
  }
  read(item: Item) {
    if (isPrivateMessage(item.payloadHex)) {
      const opened = this.messages.open(item);
      return opened.state === 'decrypted' ? opened.text : undefined;
    }
    const opened = this.#open(item);
    return opened.state === 'decrypted' ? opened.text : undefined;
  }
  place() {
    return this.locations.places(this.node)[0];
  }
}
/** Alice and Bob know each other and share a channel. Mallory only listens. */
function people() {
  const world = new World();
  const [alice, bob, mallory] = [ALICE, BOB, MALLORY].map(node => new Phone(world, node));
  alice.knows(bob);
  bob.knows(alice);
  alice.keys.generate(CHANNEL);
  bob.keys.importBundle(alice.keys.exportBundle(CHANNEL), CHANNEL);
  return { world, alice, bob, mallory };
}
const CHANNEL_TARGET: LocationTarget = { kind: 'channel', channel: CHANNEL };
const BOB_TARGET: LocationTarget = { kind: 'person', node: BOB };
const share = (from: Phone, targets: LocationTarget[], minutes = 60, precision: 0 | 1 | 2 = 0) => {
  from.at ??= {};
  from.locations.start(from.node, { targets, precision, minutes });
};

test('the format holds a position to a centimetre, and refuses anything else', () => {
  const cases = JSON.parse(
    readFileSync(
      new URL('../../packages/protocol/fixtures/private-location-v1.json', import.meta.url),
      'utf8',
    ),
  ) as { text: string; location: SharedLocation }[];
  for (const { text, location } of cases) {
    assert.equal(encodeLocation(location), text);
    assert.deepEqual(decodeLocation(text), location);
  }
  const text = cases[0].text;
  assert.equal(text.length, 26);
  for (const bad of [text + 'A', text.slice(0, -1), text.slice(0, -1) + '=', 'RLOC1:', 'hello'])
    assert.equal(decodeLocation(bad), undefined);
  assert.equal(decodeLocation(`RLOC1:${'_'.repeat(20)}`), undefined);
  assert.throws(() =>
    encodeLocation({
      kind: 'position',
      at: { latitude: 91, longitude: 0 },
      precision: 0,
      sentAt: 0,
      minutes: 0,
    }),
  );
});

test('rounding hides where in the square someone is', () => {
  for (const [precision, meters] of [
    [1, 100],
    [2, 1000],
  ] as const) {
    const middle = roundPoint(HOME, precision);
    // Anywhere else in the same square gives the very same point.
    assert.deepEqual(roundPoint(north(middle, meters * 0.4), precision), middle);
    assert.ok(Math.abs(middle.latitude - HOME.latitude) * 111_320 <= meters / 2 + 0.01);
    assert.notDeepEqual(roundPoint(north(middle, meters), precision), middle);
  }
  for (const at of [
    { latitude: 90, longitude: 180 },
    { latitude: -90, longitude: -180 },
  ]) {
    const { latitude, longitude } = roundPoint(at, 2);
    assert.ok(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180);
  }
});

test('only the people chosen can read it, and nothing readable goes on the air', () => {
  const { world, alice, bob, mallory } = people();
  share(alice, [CHANNEL_TARGET, BOB_TARGET]);
  world.run(60_000);
  assert.equal(world.air.length, 2, 'one message to each');
  assert.ok(near(bob.place().position, HOME));
  assert.equal(bob.place().direct, true, 'the one sent to Bob alone is trusted first');
  assert.equal(mallory.place(), undefined);
  for (const { hex } of world.air) {
    assert.ok(hex.startsWith('524d4504') || hex.startsWith('524d4503'));
    assert.ok(!hex.includes(bytesToHex(new TextEncoder().encode('RLOC1'))));
  }
  // It never counts as a message, on either side.
  assert.equal(bob.received.length, 0);
  assert.equal(alice.sent.length, 0);
  assert.ok(alice.locations.isSent(`${ALICE}-0`));
  assert.ok(bob.locations.isReceived({ device: BOB, origin: ALICE, messageId: `${ALICE}-0` }));
});

test("another member of a channel can't put someone else on the map", () => {
  const { alice, bob, mallory } = people();
  mallory.keys.importBundle(alice.keys.exportBundle(CHANNEL), CHANNEL);
  bob.knows(mallory);
  const text = encodeLocation({
    kind: 'position',
    at: HOME,
    precision: 0,
    sentAt: bob.world.now,
    minutes: 60,
  });
  const forge = (sign?: ReturnType<PrivateMessages['signer']>) =>
    bytesToHex(mallory.keys.encrypt(text, CHANNEL, ALICE, sign));
  // With no signature, and with Mallory's own.
  bob.hear(ALICE, 'broadcast', CHANNEL, forge(), 'x-1');
  bob.hear(ALICE, 'broadcast', CHANNEL, forge(mallory.messages.signer(MALLORY)), 'x-2');
  bob.tick();
  assert.equal(bob.place(), undefined);
  bob.hear(ALICE, 'broadcast', CHANNEL, forge(alice.messages.signer(ALICE)), 'x-3');
  bob.tick();
  assert.ok(near(bob.place().position, HOME));
});

test('it is never sent to Public, to a channel without a key, or to someone without one', () => {
  const { world, alice } = people();
  alice.at = {};
  const start = (targets: LocationTarget[]) => share(alice, targets);
  assert.throws(() => start([{ kind: 'channel', channel: 0 }]), /only be shared/);
  assert.throws(() => start([{ kind: 'person', node: ALICE }]), /only be shared/);
  assert.throws(() => start([]), /Choose who/);
  assert.throws(
    () => start([1, 2, 3, 4, 5].map(channel => ({ kind: 'channel', channel }))),
    /up to 4/,
  );
  start([
    { kind: 'channel', channel: 5 },
    { kind: 'person', node: MALLORY },
  ]);
  world.run(60_000);
  assert.equal(world.air.length, 0);
  assert.match(alice.locations.problem, /encrypted/);
});

test('an app that hands back something readable sends nothing', () => {
  const { alice } = people();
  share(alice, [CHANNEL_TARGET]);
  let sent = 0;
  alice.locations.tick({
    device: ALICE,
    canSend: true,
    fix: { ...HOME, at: alice.world.now, accuracy: 5 },
    gapMs: 0,
    seal: text => new TextEncoder().encode(text),
    send: () => `${++sent}`,
    received: [],
    read: () => undefined,
    genuine: () => true,
    sent: [],
    forgetReceived: () => {},
    forgetSent: () => {},
  });
  assert.equal(sent, 0);
  assert.match(alice.locations.problem, /never sent without encryption/);
});

test('updates follow movement, but not too often, and repeat now and then', () => {
  const { world, alice, bob } = people();
  share(alice, [BOB_TARGET], 0);
  world.run(LONG_RANGE_GAP_MS);
  assert.equal(world.air.length, 1, 'standing still');
  alice.at = north(HOME, 10);
  world.run(60_000);
  assert.equal(world.air.length, 1, 'too small a move');
  alice.at = north(HOME, 40);
  world.run(60_000);
  assert.equal(world.air.length, 2);
  alice.at = north(HOME, 90);
  world.run(60_000);
  assert.equal(world.air.length, 2, 'too soon after the last');
  world.run(LONG_RANGE_GAP_MS);
  assert.equal(world.air.length, 3);
  assert.ok(near(bob.place().position, north(HOME, 90)));
  world.run(REPEAT_MS + 20_000);
  assert.equal(world.air.length, 4);
});

test('a rounded share only goes out again from another square', () => {
  const { world, alice, bob } = people();
  const middle = roundPoint(HOME, 2);
  alice.at = middle;
  share(alice, [BOB_TARGET], 0, 2);
  world.run(LONG_RANGE_GAP_MS + 20_000);
  alice.at = north(middle, 300);
  world.run(120_000);
  assert.equal(world.air.length, 1, 'moving inside it says nothing');
  assert.ok(near(bob.place().position, middle));
  alice.at = north(middle, 900);
  world.run(20_000);
  assert.equal(world.air.length, 2);
});

test('an old or rough fix is not sent', () => {
  const { world, alice } = people();
  alice.at = { at: world.now - 10 * 60_000 };
  share(alice, [BOB_TARGET]);
  world.run(20_000);
  assert.match(alice.locations.problem, /find its location/);
  alice.at = { accuracy: 500 };
  world.run(20_000);
  assert.match(alice.locations.problem, /too rough/);
  assert.equal(world.air.length, 0);
});

test('stopping takes it off their map, even when the radio is away at the time', () => {
  const { world, alice, bob } = people();
  share(alice, [CHANNEL_TARGET, BOB_TARGET], 0);
  world.run(30_000);
  alice.canSend = false;
  alice.locations.stop(ALICE);
  assert.equal(alice.locations.sharing(ALICE), undefined);
  assert.equal(alice.locations.stopping(ALICE).length, 2);
  alice.reopen();
  alice.canSend = true;
  world.run(30_000);
  assert.equal(bob.place(), undefined);
  assert.equal(alice.locations.stopping(ALICE).length, 0);
  const sent = world.air.length;
  world.run(REPEAT_MS * 2);
  assert.equal(world.air.length, sent, 'nothing more goes out');
});

test('starting again with fewer people tells the ones left out', () => {
  const { world, alice, bob } = people();
  share(alice, [CHANNEL_TARGET, BOB_TARGET], 0);
  world.run(30_000);
  share(alice, [CHANNEL_TARGET], 0);
  world.run(30_000);
  assert.equal(bob.place().direct, false);
  assert.equal(alice.locations.stopping(ALICE).length, 0);
});

test('it ends by itself on both sides, with no message needed', () => {
  const { world, alice, bob } = people();
  share(alice, [BOB_TARGET], 60);
  world.run(59 * 60_000);
  assert.ok(bob.place());
  bob.heard = false;
  world.run(3 * 60_000);
  assert.equal(alice.locations.sharing(ALICE), undefined);
  assert.equal(bob.place(), undefined);
  const sent = world.air.length;
  world.run(REPEAT_MS * 2);
  assert.equal(world.air.length, sent);
});

test('someone who goes out of range is dropped after a day', () => {
  const { world, alice, bob } = people();
  share(alice, [BOB_TARGET], 0);
  world.run(20_000);
  bob.heard = false;
  world.run(KEEP_MS - 60_000, 60_000);
  assert.ok(bob.place());
  world.run(120_000, 60_000);
  assert.equal(bob.place(), undefined);
});

test('a recording or a late update never moves someone back', () => {
  const { world, alice, bob } = people();
  share(alice, [BOB_TARGET], 0);
  world.run(20_000);
  const first = world.air[0];
  alice.at = north(HOME, 500);
  world.run(LONG_RANGE_GAP_MS + 20_000);
  const replay = (id: string) => bob.hear(ALICE, first.to, first.channel, first.hex, id);
  replay('again');
  world.run(10_000);
  assert.ok(near(bob.place().position, north(HOME, 500)));
  alice.locations.stop(ALICE);
  world.run(20_000);
  replay('after stopping');
  world.run(10_000);
  assert.equal(bob.place(), undefined);
  assert.equal(bob.received.length, 0);
});

test('a clock that is ahead does not make a place look fresh for good', () => {
  const { world, alice, bob } = people();
  const text = encodeLocation({
    kind: 'position',
    at: HOME,
    precision: 0,
    sentAt: world.now + 5 * 60 * 60_000,
    minutes: 0,
  });
  bob.hear(ALICE, BOB, 0, bytesToHex(alice.messages.sealNow(ALICE, BOB, 0, text)!), 'x');
  world.run(10_000);
  assert.equal(bob.place().at, world.now);
});

test('only the first position gets a receipt, which shows that the keys work both ways', () => {
  const { world, alice, bob } = people();
  share(alice, [BOB_TARGET]);
  world.run(20_000);
  assert.ok(bob.place());
  const kinds: number[] = [];
  const answer = () => {
    world.now += 60_000;
    bob.messages.tick({
      device: BOB,
      canSend: true,
      received: [],
      sent: [],
      send: payload => `${kinds.push(payload[4])}`,
      forgetReceived: () => {},
      forgetSent: () => {},
    });
  };
  answer();
  assert.deepEqual(kinds, [2]);
  const { at } = bob.place();
  world.run(REPEAT_MS + 20_000);
  assert.ok(bob.place().at > at, 'another came');
  answer();
  assert.deepEqual(kinds, [2]);
});

test('sharing goes on after the app is opened again, and not while it is locked', () => {
  const { world, alice } = people();
  share(alice, [BOB_TARGET], 0, 1);
  world.run(20_000);
  assert.equal(alice.reopen().sharing(ALICE)?.precision, 1);
  alice.store.unlocked = false;
  assert.equal(alice.locations.sharing(ALICE), undefined);
  world.run(REPEAT_MS * 2);
  assert.equal(world.air.length, 1);
  alice.store.unlocked = true;
  assert.ok(alice.locations.sharing(ALICE));
});

test('damaged data shares nothing and starts again', () => {
  const { alice } = people();
  alice.store.write('locations', { v: 1, sharing: { [ALICE]: { targets: [{}] } } });
  assert.equal(alice.reopen().sharing(ALICE), undefined);
  share(alice, [BOB_TARGET]);
  assert.ok(alice.locations.sharing(ALICE));
});

test('forgetting someone takes them off until they send again', () => {
  const { world, alice, bob } = people();
  share(alice, [BOB_TARGET], 0);
  world.run(20_000);
  bob.locations.forget(BOB, ALICE);
  assert.equal(bob.place(), undefined);
  world.run(REPEAT_MS + 20_000);
  assert.ok(bob.place());
});

test('the map takes the newer of an announced and a private place', () => {
  const same = (a: string, b: string) => a === b;
  const place = { node: BOB, position: HOME, precision: 0 as const, at: 500, direct: true };
  const old = { node: BOB, name: 'Bob', heardAt: 100, position: { latitude: 1, longitude: 1 } };
  const [row] = withPlaces([old], [place], same);
  assert.deepEqual(row.position, HOME);
  assert.equal(row.name, 'Bob');
  assert.ok(row.shared);
  const newer = { ...old, heardAt: 900 };
  assert.equal(withPlaces([newer], [place], same)[0], newer);
  // Heard since, but saying nothing about where: the place keeps its own age.
  const silent = withPlaces([{ node: BOB, name: 'Bob', heardAt: 900 }], [place], same)[0];
  assert.equal(silent.shared?.at, 500);
  assert.equal(silent.heardAt, 900);
  assert.equal(withPlaces([], [place], same)[0].node, BOB);
});
