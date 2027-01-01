import { SimulatedNetwork } from './network-device.ts';
import { SimulatedUpdater } from './firmware-update.ts';
import { FrameDecoder, encodeFrame } from '../protocol/framing.ts';
import { decodeMessage, encodeMessage, type Message } from '../protocol/messages.ts';
import { UPDATE_FEATURE } from '../protocol/firmware-update.ts';
import { encodeMap } from '../protocol/map-item.ts';
import type { SerialPortLike } from '../agent-core/serial.ts';

const hex = (text: string) =>
  Array.from(new TextEncoder().encode(text), byte => byte.toString(16).padStart(2, '0')).join('');
const fixed = (degrees: number, limit: number) => Math.round((degrees + limit) * 1e7);

const REPEATER_NODE = 'node-00000000bb03c05d';
export const FIELD_DEVICE_ID = 'node-00000000a1b2c3d4';

/**
 * In the demo, Alpha 1 walks a slow loop near its post, reporting every half minute, so its trail
 * shows on the map. About 1.3 km round at a walking pace. Same loop as the mobile app's demo.
 */
const WALK = { latitude: 39.7481, longitude: -104.9752, radius: 0.0018 };
const WALK_STEP_MS = 30 * 1000;
const WALK_LOOP_MS = 18 * 60 * 1000;

type Node = {
  node: string;
  peerBoot: string;
  peerSequence: number;
  name: string;
  ageMs: number;
  latitude?: number;
  longitude?: number;
  walkStep?: number;
};
type Sent = {
  destination: string;
  channel: number;
  parts: string[];
  count: number;
  received: number;
  state: string;
  messageId?: string;
  reason?: string;
  route?: number;
  open?: boolean;
  trace?: boolean;
  pathKey?: string;
  path?: string;
};
type InboxItem = {
  sequence: number;
  origin: string;
  messageId: string;
  channel: number;
  destination?: string;
  data: string;
};

/**
 * A pretend radio with messaging, discovery and positions, for trying the portal with no hardware.
 * It answers over the real frame format and codec, so everything above the port runs as it would
 * on a board. It models the protocol's replies, not RF. Nothing here shows how a radio behaves.
 * Mirrors the mobile app's simulated device. SimulatedDevice stays the smaller recovery reference.
 */
export class FieldDevice {
  boot = 'b0000000000000000000000000000001';
  revision = 3;
  sequence = 3;
  /** Faults for trying recovery: the next save's reply is lost, or the link drops after it commits. */
  nextFault: 'none' | 'lose-result' | 'disconnect' = 'none';
  readOnly = false;
  firmware = 'simulator-field-1';
  /** Updating it changes only the name it gives its firmware. */
  readonly updater = new SimulatedUpdater('heltec-v3', firmware => {
    if (firmware) this.firmware = firmware;
    this.reboot();
  });
  /** What this radio sends to one node, for whoever plays that node (private-peers.ts). */
  onDirect?: (destination: string, channel: number, payloadHex: string) => void;
  /** Signs for a radio on the way, for whoever has the crypto to do it. Without it nobody does. */
  signPath?: (pathKey: string, node: string) => string | undefined;
  /** Sends the script's direct message, for whoever plays the node it comes from. */
  directText?: (origin: string, text: string) => void;
  config: Record<string, unknown> = {
    region: 'US',
    label: 'Reaper Dash',
    radioMode: 'mesh',
    txLevel: 1,
    txBoost: 0,
    relay: 1,
    channels: 'Public|Team||||||',
    channelIds: '00000000|9c41e2a7|00000000|00000000|00000000|00000000|00000000|00000000',
    preset: 'US915_LONG1',
    beacon: 1,
    respond: 1,
    beaconInterval: 300,
    shareLocation: 1,
    positionSource: 1,
    latitude: fixed(39.7392, 90),
    longitude: fixed(-104.9903, 180),
    screenTimeout: 60,
    screenWake: 1,
    ledEnabled: 0,
    repeater: 0,
  };
  nodes: Node[] = [
    {
      node: 'node-00000000bb01e7f2',
      peerBoot: 'c1000000000000000000000000000001',
      peerSequence: 7,
      name: 'Alpha 1',
      ageMs: 18000,
      latitude: fixed(39.7481, 90),
      longitude: fixed(-104.9752, 180),
    },
    {
      node: 'node-00000000bb02a491',
      peerBoot: 'c2000000000000000000000000000001',
      peerSequence: 4,
      name: 'Bravo 2',
      ageMs: 94000,
      latitude: fixed(39.7255, 90),
      longitude: fixed(-105.0121, 180),
    },
    {
      node: REPEATER_NODE,
      peerBoot: 'c3000000000000000000000000000001',
      peerSequence: 2,
      name: 'Relay Ridge',
      ageMs: 412000,
    },
  ];
  #messages = new Map<string, Sent>();
  #routes = new Set<string>();
  #inbox: InboxItem[] = [];
  #receipts = new Map<string, string>();
  #counter = 0;
  #tx = 12;
  #rx = 48;
  #discovery: string | undefined;
  #linkTest: { id: string; state: string; health?: Record<string, number> } | undefined;
  #linkTests = 0;
  #pairingOpenedAt = 0;
  network = new SimulatedNetwork();
  #scenarioStarted = false;
  #drop: (() => void) | undefined;
  #live = false;
  /** Whether Alpha 1 walks its loop; off for tests that need fixed positions. */
  readonly #walking: boolean;
  /** How quickly scripted traffic arrives. Tests pass 0 to run it on the next tick. */
  readonly #pace: number;

  /** This board's device ID. Tests that need two boards give the second its own. */
  id: string;
  /** What this radio can recognize without being named (D77), as `channel` or node ID. */
  addresses = new Map<string, string>();

  constructor(options: { pace?: number; scenario?: boolean; id?: string } = {}) {
    this.id = options.id ?? FIELD_DEVICE_ID;
    this.#pace = options.pace ?? 1;
    if (options.scenario === false) this.#scenarioStarted = true;
    this.#walking = options.scenario !== false;
  }

  /** Drops the link the way losing range or the cable would. The device stays as it was. */
  drop() {
    this.#drop?.();
  }
  /** Reboots: settings stay, and volatile receipts go with a new boot identity. */
  reboot() {
    this.boot = `b${(Number.parseInt(this.boot.slice(-8), 16) + 1).toString(16).padStart(31, '0')}`;
    this.#receipts.clear();
    this.addresses.clear();
    this.#messages.clear();
    this.drop();
  }
  /** Lets a message arrive as though heard on the radio. */
  receiveRadio(fields: {
    origin: string;
    text?: string;
    payloadHex?: string;
    channel?: number;
    destination?: string;
  }) {
    this.#inbox.push({
      sequence: this.#inbox.length + 1,
      origin: fields.origin,
      messageId: `m-${this.boot.slice(-6)}-${++this.#counter}`,
      channel: fields.channel ?? 0,
      ...(fields.destination ? { destination: fields.destination } : {}),
      data: fields.payloadHex ?? hex(fields.text ?? ''),
    });
    this.#rx++;
  }

  #later(callback: () => void, ms: number) {
    setTimeout(() => {
      if (this.#live) callback();
    }, ms * this.#pace);
  }

  #scenario() {
    if (this.#scenarioStarted) return;
    this.#scenarioStarted = true;
    this.#later(
      () =>
        this.receiveRadio({
          origin: 'node-00000000bb01e7f2',
          text: 'Alpha on station at the north gate.',
        }),
      2500,
    );
    this.#later(
      () =>
        this.receiveRadio({
          origin: 'node-00000000bb02a491',
          text: encodeMap({
            operation: 'put',
            item: {
              id: '5f0b7a52-8f6e-4f0e-9d2b-1a7c3e9d4b10',
              revision: 2,
              geometry: 'point',
              type: 'core/point',
              color: '#b2dda3',
              name: 'Rally point',
              note: 'Regroup here at 1800.',
              coordinates: [fixed(39.7442, 90), fixed(-105.0015, 180)],
              metadata: {},
            },
          }),
        }),
      6000,
    );
    this.#later(() => {
      const origin = 'node-00000000bb01e7f2',
        text = 'Can you confirm your position?';
      if (this.directText) this.directText(origin, text);
      else this.receiveRadio({ origin, destination: this.id, text });
    }, 11000);
  }

  createPort(): SerialPortLike {
    let input!: ReadableStreamDefaultController<Uint8Array>;
    let link: string | undefined;
    const decoder = new FrameDecoder();
    const send = (message: Record<string, unknown>) => {
      if (!this.#live) return;
      input.enqueue(encodeFrame(encodeMessage({ link, ...message } as Message)));
    };
    const disconnect = () => {
      if (!this.#live) return;
      this.#live = false;
      input.error(new Error('simulated disconnect'));
    };
    return {
      readable: new ReadableStream({
        start(controller) {
          input = controller;
        },
        cancel: () => {
          this.#live = false;
        },
      }),
      writable: new WritableStream({
        write: bytes => {
          if (!this.#live) throw new Error('simulated port closed');
          decoder.feed(bytes, payload => {
            const block = this.updater.block(payload);
            if (block) {
              if (link) send({ ...block, boot: this.boot });
              return;
            }
            const message = decodeMessage(payload);
            if (message.type === 'hello') link = message.link;
            else if (message.link !== link) return;
            this.#handle(message, send, disconnect);
          });
        },
      }),
      open: async () => {
        if (this.#drop) throw new Error('simulated device already connected');
        this.#live = true;
        this.#drop = disconnect;
      },
      close: async () => {
        this.#live = false;
        if (this.#drop === disconnect) this.#drop = undefined;
      },
    };
  }

  #handle(
    message: Message,
    send: (message: Record<string, unknown>) => void,
    disconnect: () => void,
  ) {
    const boot = this.boot;
    switch (message.type) {
      case 'hello':
        send({
          type: 'welcome',
          device: this.id,
          boot,
          minVersion: 1,
          maxVersion: 1,
          configSchema: 1,
          // Every feature through Bluetooth pairing, or only the read-only minimum.
          features: this.readOnly
            ? 2
            : 32767 |
              65536 |
              131072 |
              262144 |
              524288 |
              2097152 |
              4194304 |
              8388608 |
              16777216 |
              UPDATE_FEATURE,
          maxPayload: 2048,
          receiptCapacity: 32,
          ownerCapacity: 8,
          ownerAdmitted: 1,
          regions: 7,
          maxLabelBytes: 64,
          firmware: this.firmware,
          radioVersion: 3,
          messageVersion: 1,
          maxMessageBytes: 1024,
          messageCapacity: 8,
          radioSchema: 1,
          maxChannels: 8,
          inboxVersion: 1,
          inboxCapacity: 8,
          discoveryVersion: 1,
          nodeCapacity: 32,
          locationVersion: 1,
          screenVersion: 1,
          channelIdVersion: 1,
        });
        this.#scenario();
        return;
      case 'sync':
        send({
          type: 'snapshot',
          boot,
          request: message.request,
          sequence: this.sequence,
          revision: this.revision,
          ...this.config,
        });
        return;
      case 'ping':
        send({ type: 'pong', boot, request: message.request });
        return;
      case 'configure':
        this.#configure(message, send, disconnect);
        return;
      case 'query':
        send({
          type: 'result',
          boot,
          id: message.id,
          outcome: this.#receipts.get(message.id) ?? 'unknown',
          revision: this.revision,
        });
        return;
      case 'submit':
        this.#submit(message, send);
        return;
      case 'messageQuery':
        this.#messageStatus(message.id, send);
        return;
      case 'radioQuery':
        send({
          type: 'radioStatus',
          boot,
          request: message.request,
          state: this.config.radioMode === 'off' ? 'off' : 'ready',
          reason:
            this.config.radioMode === 'off'
              ? 'disabled'
              : (this.network.reason ?? (this.config.repeater ? 'repeater' : 'ready')),
          probe: 1,
          transmitted: this.#tx,
          received: this.#rx,
          revision: this.revision,
          heapFree: 148320,
          stackFree: 2912,
          lastRssi: 104,
          lastSnr: 150,
          ...(this.config.repeater
            ? { uptime: 3900, forwarded: 27, batteryPercent: 91, batteryMv: 4080 }
            : {}),
        });
        return;
      case 'inboxQuery':
        send({
          type: 'inboxHead',
          boot,
          request: message.request,
          oldest: this.#inbox.length ? 1 : 0,
          latest: this.#inbox.length,
        });
        return;
      case 'inboxRead': {
        const item = this.#inbox.find(row => row.sequence === message.sequence);
        if (!item) {
          send({
            type: 'inboxMissing',
            boot,
            request: message.request,
            sequence: message.sequence,
          });
          return;
        }
        const chunks = item.data.match(/.{1,64}/g) ?? [''];
        send({
          type: 'inboxItem',
          boot,
          request: message.request,
          sequence: item.sequence,
          origin: item.origin,
          messageId: item.messageId,
          channel: item.channel,
          part: message.part,
          count: chunks.length,
          data: chunks[message.part],
          ...(item.destination ? { destination: item.destination } : {}),
        });
        return;
      }
      case 'discover':
        if (message.action === 1) {
          this.#discovery = 'collecting';
          this.#later(() => {
            this.#discovery = 'complete';
            // Each answer is a new report, as from a real radio.
            for (const row of this.nodes) {
              row.peerSequence++;
              row.ageMs = 0;
            }
          }, 3000);
        }
        send({
          type: 'discoveryStatus',
          boot,
          id: message.id,
          state: this.#discovery ?? 'unknown',
          replies: this.#discovery === 'complete' ? this.nodes.length : 0,
          sequence: 1,
        });
        return;
      case 'linkTest':
        this.#runLinkTest(message, send);
        return;
      case 'nodeQuery':
        this.#nodeQuery(message, send);
        return;
      case 'networkQuery':
      case 'networkFill':
      case 'teamLoad':
      case 'networkErase':
      case 'networkAdvance':
        send({ ...this.network.handle(message), boot });
        return;
      case 'addressLoad': {
        if (message.action === 0) this.addresses.clear();
        else this.addresses.set(message.node ?? String(message.channel), message.key ?? '');
        const people = [...this.addresses.keys()].filter(name => name.startsWith('node-')).length;
        send({
          type: 'addressStatus',
          boot,
          request: message.request,
          state: 'ok',
          channels: this.addresses.size - people,
          people,
        });
        return;
      }
      case 'updateRequest':
        send({ ...this.updater.handle(message), boot });
        return;
      case 'deviceReset':
        send({ type: 'deviceResetStatus', boot, request: message.request, state: 'ok' });
        this.#later(() => {
          const bytes = crypto.getRandomValues(new Uint8Array(8));
          this.id = `node-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
          if (message.action === 2) {
            this.config = { ...this.config, label: 'Reaper Mesh', shareLocation: 0 };
            this.network = new SimulatedNetwork();
            this.nodes = [];
          }
          this.reboot();
        }, 500);
        return;
      case 'pairingRequest': {
        if (message.open === 1) this.#pairingOpenedAt = Date.now();
        const seconds = this.#pairingOpenedAt
          ? 120 - Math.floor((Date.now() - this.#pairingOpenedAt) / 1000)
          : 0;
        const open = seconds > 0;
        send({
          type: 'pairingStatus',
          boot,
          request: message.request,
          state: open ? 'open' : 'closed',
          seconds: Math.max(0, seconds),
          bonds: 0,
          ...(open ? { name: 'Reaper-SIM0' } : {}),
        });
        return;
      }
      default:
    }
  }

  /** Every eighth test goes unanswered. The readings are made up, and say nothing about range. */
  #runLinkTest(
    message: Extract<Message, { type: 'linkTest' }>,
    send: (message: Record<string, unknown>) => void,
  ) {
    const base = { type: 'linkTestStatus', boot: this.boot, id: message.id, waitMs: 0 };
    if (message.action === 1 && this.#linkTest?.id !== message.id) {
      const reason =
        this.config.radioMode !== 'mesh' && !this.config.repeater
          ? 'blocked'
          : this.nodes.some(node => node.node === message.destination)
            ? undefined
            : 'invalid-destination';
      if (reason) return send({ ...base, state: 'rejected', reason });
      const test = {
        id: message.id,
        state: 'queued',
        // One of the made-up nodes is a repeater, and says how it is when asked.
        ...(message.detail === 1 && message.destination === REPEATER_NODE
          ? { health: { uptime: 1036800, forwarded: 4182, batteryPercent: 76, batteryMv: 3940 } }
          : {}),
      };
      const lost = ++this.#linkTests % 8 === 0;
      this.#linkTest = test;
      this.#tx++;
      this.#later(() => (test.state = 'sent'), 300);
      this.#later(() => (test.state = lost ? 'lost' : 'answered'), lost ? 3500 : 800);
    }
    const state = this.#linkTest?.id === message.id ? this.#linkTest.state : 'unknown';
    send({
      ...base,
      state,
      ...(state === 'lost' ? { reason: 'no-answer' } : {}),
      ...(state === 'answered'
        ? {
            waitMs: Math.round(2000 * this.#pace),
            roundTripMs: 690,
            heardRssi: 92 - (this.#linkTests % 5),
            heardSnr: 108 + (this.#linkTests % 7),
            replyRssi: 95 - (this.#linkTests % 4),
            replySnr: 112 + (this.#linkTests % 6),
            ...(this.#linkTest?.health ?? {}),
          }
        : {}),
    });
  }

  #configure(
    message: Extract<Message, { type: 'configure' }>,
    send: (message: Record<string, unknown>) => void,
    disconnect: () => void,
  ) {
    const reply = (outcome: string) =>
      send({ type: 'result', boot: this.boot, id: message.id, outcome, revision: this.revision });
    const prior = this.#receipts.get(message.id);
    if (prior) return reply(prior);
    if (this.readOnly) return reply('rejected');
    const fault = this.nextFault;
    this.nextFault = 'none';
    if (message.expectedRevision !== this.revision) {
      this.#receipts.set(message.id, 'conflict');
      return reply('conflict');
    }
    const fields: Record<string, unknown> = { ...message };
    for (const key of ['type', 'link', 'boot', 'id', 'expectedRevision']) delete fields[key];
    this.config = { ...this.config, ...fields };
    this.revision++;
    this.sequence++;
    this.#receipts.set(message.id, 'committed');
    if (fault === 'disconnect') return disconnect();
    if (fault === 'lose-result') return;
    reply('committed');
    send({
      type: 'event',
      boot: this.boot,
      sequence: this.sequence,
      revision: this.revision,
      ...this.config,
    });
  }

  #submit(
    message: Extract<Message, { type: 'submit' }>,
    send: (message: Record<string, unknown>) => void,
  ) {
    let entry = this.#messages.get(message.id);
    if (!entry) {
      entry = {
        destination: message.destination,
        channel: message.channel,
        parts: [],
        count: message.count,
        received: 0,
        state: 'receiving',
        ...(message.open ? { open: true } : {}),
        ...(message.trace ? { trace: true } : {}),
      };
      this.#messages.set(message.id, entry);
    }
    entry.parts[message.part] = message.data;
    entry.received = (entry.received | (2 ** message.part)) >>> 0; // Unsigned: up to 32 chunks.
    if (entry.received === 2 ** entry.count - 1 && entry.state === 'receiving') {
      const sent = entry;
      if (sent.channel && !this.addresses.has(String(sent.channel))) {
        sent.state = 'rejected';
        sent.reason = 'address-needed';
        return this.#messageStatus(message.id, send);
      }
      sent.state = 'queued';
      sent.messageId = `m-${this.boot.slice(-6)}-${++this.#counter}`;
      this.#later(() => {
        sent.state = 'transmitted';
        this.#tx++;
        if (sent.destination !== 'broadcast')
          this.onDirect?.(sent.destination, sent.channel, sent.parts.join(''));
        if (sent.destination !== 'broadcast')
          this.#later(() => {
            sent.state = 'acknowledged';
            // As on a radio, the first message finds the route and later ones follow it. One whose
            // header names people does neither.
            if (!sent.open) {
              if (this.#routes.has(sent.destination)) sent.route = 2;
              this.#routes.add(sent.destination);
            }
            const relay = this.nodes.find(row => row.name === 'Relay Ridge');
            if (sent.trace && this.signPath && relay && relay.node !== sent.destination) {
              sent.pathKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
                byte.toString(16).padStart(2, '0'),
              ).join('');
              sent.path = this.signPath(sent.pathKey, relay.node);
            }
            this.#messageStatus(message.id, send);
          }, 300);
        this.#messageStatus(message.id, send);
      }, 200);
    }
    this.#messageStatus(message.id, send);
  }

  #messageStatus(id: string, send: (message: Record<string, unknown>) => void) {
    const entry = this.#messages.get(id);
    send({
      type: 'messageStatus',
      boot: this.boot,
      id,
      state: entry?.state ?? 'unknown',
      received: entry?.received ?? 0,
      ...(entry?.messageId ? { messageId: entry.messageId } : {}),
      ...(entry?.reason ? { reason: entry.reason } : {}),
      ...(entry?.route ? { route: entry.route } : {}),
      ...(entry?.pathKey ? { pathKey: entry.pathKey } : {}),
      ...(entry?.path ? { path: entry.path } : {}),
    });
  }

  /** Moves the demo's walker to where it is now, as a new report from it. */
  #walk(now = Date.now()) {
    const row = this.nodes.find(item => item.name === 'Alpha 1');
    if (!row) return;
    const step = Math.floor(now / WALK_STEP_MS);
    if (row.walkStep === step) return;
    row.walkStep = step;
    const turn = (2 * Math.PI * ((step * WALK_STEP_MS) % WALK_LOOP_MS)) / WALK_LOOP_MS;
    const latitude = WALK.latitude + WALK.radius * Math.sin(turn);
    const longitude =
      WALK.longitude + (WALK.radius * Math.cos(turn)) / Math.cos((WALK.latitude * Math.PI) / 180);
    row.latitude = fixed(latitude, 90);
    row.longitude = fixed(longitude, 180);
    row.peerSequence++;
    row.ageMs = 0;
  }

  #nodeQuery(
    message: Extract<Message, { type: 'nodeQuery' }>,
    send: (message: Record<string, unknown>) => void,
  ) {
    if (this.#walking) this.#walk();
    const base = {
      type: 'nodeReply',
      boot: this.boot,
      request: message.request,
      generation: 1,
      cursor: message.cursor,
      total: this.nodes.length,
    };
    if (message.generation === 0 && message.cursor === 0) {
      send({ ...base, state: 'head' });
      return;
    }
    const row = this.nodes[message.cursor];
    if (!row) {
      send({ ...base, state: 'changed' });
      return;
    }
    send({
      ...base,
      state: 'item',
      node: row.node,
      peerBoot: row.peerBoot,
      peerSequence: row.peerSequence,
      name: row.name,
      ageMs: row.ageMs,
      ...(row.node === REPEATER_NODE ? { repeater: 1 } : {}),
      ...(row.latitude !== undefined
        ? {
            positionSource: 1,
            latitude: row.latitude,
            longitude: row.longitude,
            positionAgeMs: 0,
          }
        : {}),
    });
  }
}
