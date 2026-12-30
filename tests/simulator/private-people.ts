// Two or more people's apps on a pretend radio, for the private message tests. Storage, the clock and
// the air are all in the test's hands.
import {
  PrivateMessages,
  type PrivateLink,
  type ReceivedItem,
} from '../../packages/agent-core/private-messages.ts';
import type { SigningPrimitives } from '../../packages/agent-core/signing.ts';
import type { StoreSection } from '../../packages/agent-core/private-store.ts';
import {
  bytesToHex,
  hexToBytes,
  isPrivateControl,
  parsePrivateFrame,
} from '../../packages/protocol/private-message.ts';
import { sodiumPrimitives } from '../../agents/web/private-crypto.ts';

export const ALICE = 'node-00000000a1b2c3d4';
export const BOB = 'node-00000000bb01e7f2';
export const MALLORY = 'node-00000000deadbeef';

export class TestStore {
  unlocked = true;
  full = false;
  sections = new Map<StoreSection, string>();
  read(section: StoreSection) {
    const raw = this.sections.get(section);
    return raw === undefined ? undefined : JSON.parse(raw);
  }
  write(section: StoreSection, value: unknown) {
    if (!this.unlocked) throw new Error('locked');
    if (this.full) throw new Error('storage full');
    this.sections.set(section, JSON.stringify(value));
  }
}
type Upload = { id: string; device: string; state: string; payloadHex: string; to: string };

/** The air: what every radio sent, delivered only when a test says so. */
export class Air {
  now = 1_800_000_000_000;
  people: Person[] = [];
  /** Everything put on the air, oldest first. */
  log: { from: string; to: string; channel: number; hex: string }[] = [];
  #count = 0;
  /** Hears a frame as though from `from`, whoever really sent it. */
  deliver(from: string, to: string, hex: string, channel = 0) {
    const messageId = `m-${++this.#count}`;
    for (const person of this.people)
      if (person.node === to && person.on)
        person.received.push({
          device: to,
          origin: from,
          destination: to,
          channel,
          messageId,
          payloadHex: hex,
        });
  }
  kinds(from?: string) {
    return this.log
      .filter(row => !from || row.from === from)
      .map(row => parsePrivateFrame(hexToBytes(row.hex))?.kind ?? 'open');
  }
  /** Lets time pass, with every app that is open working and every radio delivering. */
  run(ms = 30_000, step = 1000) {
    for (let at = 0; at < ms; at += step) {
      this.now += step;
      for (const person of this.people) if (person.open) person.tick();
    }
  }
}
export class Person {
  received: ReceivedItem[] = [];
  uploads: Upload[] = [];
  /** Whether the radio is on, and whether the app is open. */
  on = true;
  open = true;
  /** Whether what this radio sends is heard. */
  heard = true;
  busy = false;
  store = new TestStore();
  engine: PrivateMessages;
  readonly air: Air;
  readonly node: string;
  #crypto: SigningPrimitives;
  #count = 0;
  constructor(
    air: Air,
    node: string,
    options: { settled?: boolean; crypto?: SigningPrimitives } = {},
  ) {
    this.air = air;
    this.node = node;
    this.#crypto = options.crypto ?? sodiumPrimitives;
    this.engine = this.#start();
    air.people.push(this);
    this.engine.prepare(node);
    if (options.settled ?? true) this.engine.settle(node);
  }
  #start() {
    return new PrivateMessages(this.#crypto, this.store, () => this.air.now);
  }
  /** Closes and opens the app. What the radio's inbox still holds is read again, as on a board. */
  restart() {
    this.engine = this.#start();
  }
  /** Loses everything the app saved. */
  lose() {
    this.store = new TestStore();
    this.restart();
    this.engine.prepare(this.node);
    this.engine.settle(this.node);
  }
  link(): PrivateLink {
    return {
      device: this.node,
      canSend: !this.busy,
      send: (payload, destination, channel) => {
        const id = `up-${this.node.slice(-4)}-${++this.#count}`;
        const payloadHex = bytesToHex(payload);
        this.uploads.push({
          id,
          device: this.node,
          state: 'acknowledged',
          payloadHex,
          to: destination,
        });
        this.air.log.push({ from: this.node, to: destination, channel, hex: payloadHex });
        if (this.heard) this.air.deliver(this.node, destination, payloadHex, channel);
        return id;
      },
      received: [...this.received],
      sent: [...this.uploads],
      forgetReceived: item => {
        this.received = this.received.filter(row => row.messageId !== item.messageId);
      },
      forgetSent: id => {
        this.uploads = this.uploads.filter(row => row.id !== id);
      },
    };
  }
  tick() {
    this.engine.tick(this.link());
  }
  say(to: string, text: string) {
    return this.engine.send(this.node, to, 0, text);
  }
  /** What this person's screen would show of what they received. */
  read() {
    return this.received
      .filter(item => !isPrivateControl(item.payloadHex))
      .map(item => this.engine.open(item));
  }
  texts() {
    return this.read()
      .filter(row => row.state === 'decrypted')
      .map(row => row.text);
  }
  results() {
    return this.uploads.map(row => this.engine.sentText(row.id)?.result);
  }
}
export function meet() {
  const air = new Air();
  return { air, alice: new Person(air, ALICE), bob: new Person(air, BOB) };
}
