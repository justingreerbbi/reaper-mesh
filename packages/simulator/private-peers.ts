import type { SigningPrimitives } from '../agent-core/signing.ts';
import { PrivateMessages, type ReceivedItem } from '../agent-core/private-messages.ts';
import type { StoreSection } from '../agent-core/private-store.ts';
import { messageReference } from '../agent-core/reactions.ts';
import { bytesToHex } from '../protocol/private-message.ts';

/** The demo's people whose app is open. Relay Ridge has a radio and no app, so it never answers. */
export const PEERS_WITH_APPS = ['node-00000000bb01e7f2', 'node-00000000bb02a491'];

class VolatileStore {
  readonly unlocked = true;
  #sections = new Map<StoreSection, unknown>();
  read(section: StoreSection) {
    return this.#sections.get(section);
  }
  write(section: StoreSection, value: unknown) {
    this.#sections.set(section, value);
  }
}
/** The simulated radio they are heard on. */
type PeerRadio = {
  readonly id: string;
  onDirect?: (destination: string, channel: number, payloadHex: string) => void;
  directText?: (origin: string, text: string) => void;
  receiveRadio(message: {
    origin: string;
    destination: string;
    channel: number;
    payloadHex: string;
  }): void;
};
type Peer = { node: string; app: PrivateMessages; received: ReceivedItem[] };

/**
 * Plays the other people of a simulated radio, each running the real private message code, so a
 * demo goes through the same key swap, messages and receipts as two boards would. Nothing is saved.
 * The mobile app's demo uses this file too.
 */
export class PrivatePeers {
  #device: PeerRadio;
  #peers: Peer[];
  #count = 0;
  #hash: SigningPrimitives['hash'];
  /** Who has already reacted to something. */
  #reacted = new Set<string>();

  constructor(device: PeerRadio, crypto: SigningPrimitives, nodes = PEERS_WITH_APPS) {
    this.#device = device;
    this.#hash = crypto.hash;
    this.#peers = nodes.map((node, index) => {
      const app = new PrivateMessages(crypto, new VolatileStore());
      // The same key each time, so a demo opened again doesn't warn that everyone's key changed.
      app.importKey(node, { node, secret: (0x21 + index).toString(16).repeat(32) });
      return { node, app, received: [] };
    });
    device.onDirect = (destination, channel, payloadHex) => {
      this.#peers
        .find(peer => peer.node === destination)
        ?.received.push({
          device: destination,
          origin: device.id,
          destination,
          channel,
          messageId: `peer-${++this.#count}`,
          payloadHex,
        });
    };
    device.directText = (origin, text) => this.say(origin, text);
  }
  /** Has one of them write to this radio. */
  say(node: string, text: string) {
    this.#peer(node).app.send(node, this.#device.id, 0, text);
  }
  /** Has one of them react to a message this radio sent them. */
  react(node: string, item: ReceivedItem, reaction: number) {
    const to = messageReference(this.#hash, { ...item, key: '', sender: item.origin });
    const payload =
      to &&
      this.#peer(node).app.sealNow(node, this.#device.id, item.channel, {
        kind: 'reaction',
        to,
        reaction,
        writtenAt: Date.now(),
      });
    if (!payload) return;
    this.#device.receiveRadio({
      origin: node,
      destination: this.#device.id,
      channel: item.channel,
      payloadHex: bytesToHex(payload),
    });
  }
  /** What one of them has read, for tests. */
  read(node: string) {
    const peer = this.#peer(node);
    return peer.received.map(item => peer.app.open(item)).filter(row => row.state === 'decrypted');
  }
  /** Has one of them reinstall their app, which gives them a new key. */
  reinstall(node: string, crypto: SigningPrimitives) {
    const peer = this.#peer(node);
    peer.app = new PrivateMessages(crypto, new VolatileStore());
    peer.app.prepare(node);
    peer.app.settle(node);
    peer.received = [];
  }
  /** Lets each of them handle what arrived. Call it now and then while the radio is connected. */
  tick() {
    for (const peer of this.#peers) {
      peer.app.tick({
        device: peer.node,
        canSend: true,
        received: [...peer.received],
        sent: [],
        send: (payload, destination, channel) => {
          if (destination === this.#device.id)
            this.#device.receiveRadio({
              origin: peer.node,
              destination,
              channel,
              payloadHex: bytesToHex(payload),
            });
          return `peer-${++this.#count}`;
        },
        forgetReceived: item => {
          peer.received = peer.received.filter(row => row.messageId !== item.messageId);
        },
        forgetSent: () => {},
      });
      this.#answer(peer);
    }
  }
  /** Each gives the first message they can read a thumbs up, so a demo shows what one looks like. */
  #answer(peer: Peer) {
    if (this.#reacted.has(peer.node)) return;
    const first = peer.received.find(item => peer.app.open(item).state === 'decrypted');
    if (!first) return;
    this.#reacted.add(peer.node);
    this.react(peer.node, first, 1);
  }
  #peer(node: string) {
    const peer = this.#peers.find(row => row.node === node);
    if (!peer) throw new Error('no app plays this node');
    return peer;
  }
}
