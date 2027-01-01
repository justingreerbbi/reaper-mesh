import { positionFields, readPosition, validPosition } from '../protocol/position-config.ts';
import {
  ledFields,
  otherNetworksFields,
  repeaterFields,
  readRepeater,
  readOtherNetworks,
  readLed,
  readScreen,
  screenFields,
  validScreen,
} from '../protocol/screen-config.ts';
import { Discovery } from './discovery.ts';
import { LinkTests } from './link-test.ts';
import { AddressSync, type AddressKeys } from './addresses.ts';
import { FirmwareUpdate, type FirmwareImage, type UpdateOutput } from './firmware-update.ts';
import { UPDATE_FEATURE } from '../protocol/firmware-update.ts';
import { discoveryFields, validDiscovery } from '../protocol/discovery-config.ts';
import * as recovery from './recovery-data.ts';
import { FrameDecoder, encodeFrame } from '../protocol/framing.ts';
import { decodeMessage, encodeMessage, type Message } from '../protocol/messages.ts';
import { Synchronizer, type Config } from './sync.ts';
import {
  DEFAULT_TX_LEVEL,
  TX_LEVELS,
  isRadioPreset,
  legacyChannelIds,
  radioFields,
  channelList,
  validRadio,
} from '../protocol/radio-config.ts';
import { InboxReader } from './inbox.ts';
import { Messaging } from './messaging.ts';
import { Commands, type ConfigCommand } from './commands.ts';
import { capabilities, writeBlockReason, type Capabilities } from '../protocol/capabilities.ts';

/** Caller-driven serial lifecycle; adapters deliver bytes and drain bounded writes. */
export class Connection {
  readonly sync = new Synchronizer();
  readonly commands: Commands;
  readonly messaging: Messaging;
  readonly discovery: Discovery;
  readonly linkTests: LinkTests;
  readonly inbox = new InboxReader();
  readonly #addresses = new AddressSync();
  /** New firmware on its way to the radio (D91). It outlives the connection. */
  readonly firmwareUpdate = new FirmwareUpdate();
  /** What the radio said to the last request to change its ID or erase itself. */
  resetState: string | undefined;
  #resetPending = 0;
  radioInfo: Extract<Message, { type: 'radioStatus' }> | undefined;
  /** Held in memory only: it can carry a live passkey, so it is never journaled. */
  pairing: Extract<Message, { type: 'pairingStatus' }> | undefined;
  /** Which network the radio belongs to (D50). It never carries a key, only fingerprints. */
  network: Extract<Message, { type: 'networkStatus' }> | undefined;
  /** How many times the device said a new message arrived. A hint: the inbox is read by query. */
  inboxAlerts = 0;
  #networkRequest = 0;
  #networkPending = 0;
  #networkDeadline = 0;
  #nextNetwork = 0;
  #pairingWatched = false;
  #pairingRequest = 0;
  #pairingPending = 0;
  #pairingDeadline = 0;
  #nextPairing = 0;
  radioError: string | undefined;
  #radioRequest = 0;
  #radioPending = 0;
  #nextRadio = 0;
  #radioDeadline = 0;
  #radioTimeouts = 0;
  #commandDevices = new Map<string, string>();
  device: string | undefined;
  error: string | undefined;
  capabilities: Capabilities | undefined;
  recoveryError: string | undefined;
  #persist: ((state: ReturnType<Connection['exportJournal']>) => void) | undefined;
  #checkpointing = false;
  get writeBlockReason() {
    return this.recoveryError ?? writeBlockReason(this.capabilities);
  }
  #decoder = new FrameDecoder();
  #outgoing: Uint8Array[] = [];
  #link = '';
  #usedLinks = new Set<string>();
  #now = 0;
  #deadline = 0;
  #nextPing = 0;
  #nextHello = 0;
  #hello: Uint8Array = new Uint8Array();
  #ping = 0;
  #awaitingPong = false;
  #request = 0;

  constructor(incarnation: string = crypto.randomUUID()) {
    this.commands = new Commands(this.sync, incarnation);
    this.discovery = new Discovery(incarnation);
    this.linkTests = new LinkTests(incarnation);
    this.messaging = new Messaging(this.sync, incarnation);
  }

  exportJournal() {
    return {
      version: 1,
      incarnation: this.commands.incarnation,
      commands: this.commands.exportState(),
      commandDevices: this.commands.history.map(entry => ({
        id: entry.command.id,
        device: this.#commandDevices.get(entry.command.id),
      })),
      discovery: this.discovery.exportState(),
      messages: this.messaging.exportState(),
      received: this.inbox.history,
      inboxSeen: this.inbox.exportSeen(),
    };
  }
  static fromJournal(value: unknown) {
    const state = recovery.object(value);
    if (state.version !== 1) throw new Error('unsupported recovery journal');
    const connection = new Connection(recovery.id(state.incarnation));
    if (state.discovery !== undefined) connection.discovery.restoreState(state.discovery);
    connection.commands.restoreState(state.commands);
    connection.messaging.restoreState(state.messages);
    connection.inbox.restoreHistory(state.received);
    if (state.inboxSeen !== undefined) connection.inbox.restoreSeen(state.inboxSeen);
    const mapping = new Map<string, string>();
    for (const raw of recovery.list(state.commandDevices)) {
      const item = recovery.object(raw);
      const id = recovery.sequence(item.id, connection.commands.incarnation).id;
      if (mapping.has(id) || !connection.commands.history.some(entry => entry.command.id === id))
        throw new Error('invalid recovery device map');
      mapping.set(id, recovery.id(item.device));
    }
    if (mapping.size !== connection.commands.history.length)
      throw new Error('missing recovery device map');
    connection.#commandDevices = mapping;
    return connection;
  }
  persistence(save: (state: ReturnType<Connection['exportJournal']>) => void) {
    this.#persist = save;
    this.#checkpoint();
  }
  retryRecoveryStorage() {
    this.#checkpoint();
    return !this.recoveryError;
  }
  forgetReceived(device: string, origin: string, messageId: string) {
    if (this.inbox.forget(device, origin, messageId)) this.#checkpoint();
  }
  /** The person has been told that messages were missed. */
  dismissInboxGap() {
    this.inbox.clearGap();
    this.#checkpoint();
  }
  forgetMessage(id: string) {
    this.messaging.forget(id);
    this.#checkpoint();
  }
  #checkpoint(strict = false) {
    if (!this.#persist || this.#checkpointing) return;
    this.#checkpointing = true;
    try {
      this.#persist(this.exportJournal());
      this.recoveryError = undefined;
    } catch (error) {
      this.recoveryError = `Recovery storage unavailable: ${error instanceof Error ? error.message : String(error)}`;
      if (strict) {
        this.close(this.recoveryError);
        throw new Error(this.recoveryError);
      }
    } finally {
      this.#checkpointing = false;
    }
  }

  get supportsPosition() {
    return (
      this.supportsDiscovery &&
      this.capabilities?.locationVersion === 1 &&
      !!(this.capabilities.features & 256)
    );
  }
  /** Channels are identified by on-air ID rather than slot number (D45). */
  get supportsPairing() {
    return !!(this.capabilities && this.capabilities.features & 8192);
  }
  get supportsNetwork() {
    return !!(this.capabilities && this.capabilities.features & 16384);
  }
  /** The radio follows key rotation, and accepts epoch proofs (D52). */
  get supportsRotation() {
    return this.supportsNetwork && !!(this.capabilities!.features & 65536);
  }
  /**
   * Network commands (D50). Keys pass straight through to the device and are kept nowhere here, not
   * even in the journal. They are never retried: a lost reply is settled by the next status query,
   * and repeating the same fill is harmless on the device. The device refuses fills and erases
   * without physical access, and that refusal is reported in `network.state`.
   */
  get networkBusy() {
    return this.#networkPending !== 0;
  }
  chooseOpenMode(now: number) {
    this.#sendNetwork({ type: 'networkFill', networkMode: 1, generation: 0, epoch: 0 }, now);
  }
  fillTeam(
    keys: {
      generation: number;
      epoch: number;
      relayChain: string;
      deviceKey: string;
      proof: string;
      cover: string;
    },
    now: number,
  ) {
    this.#sendNetwork({ type: 'networkFill', networkMode: 2, ...keys }, now);
  }
  loadTeamKey(key: { generation: number; epoch: number; teamChain: string }, now: number) {
    this.#sendNetwork({ type: 'teamLoad', ...key }, now);
  }
  /** Tells the radio an epoch has started. It announces this over the air, and it carries a loaded team key forward. */
  advanceNetwork(advance: { epoch: number; proof: string }, now: number) {
    if (!this.supportsRotation) throw new Error('This device cannot rotate keys');
    this.#sendNetwork({ type: 'networkAdvance', ...advance }, now);
  }
  eraseNetwork(now: number) {
    this.#sendNetwork({ type: 'networkErase' }, now);
  }
  #sendNetwork(command: Record<string, unknown> & { type: string }, now: number) {
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now) || !this.supportsNetwork)
      throw new Error('This device cannot change its radio network');
    if (this.#networkPending) throw new Error('The device is still answering');
    this.#networkPending = ++this.#networkRequest;
    this.#networkDeadline = now + 3000;
    this.#send({
      ...command,
      link: this.#link,
      boot: this.sync.boot!,
      request: this.#networkPending,
    } as Message);
  }
  #clearNetwork() {
    this.network = undefined;
    this.inboxAlerts = 0;
    this.#networkRequest = this.#networkPending = this.#nextNetwork = 0;
  }
  /** Packets between people and on private channels don't say who they are for (D77). */
  get supportsAddresses() {
    return !!((this.capabilities?.features ?? 0) & 2097152);
  }
  /**
   * Keeps the radio's address keys the same as the app's, for the channels it is on. The app also keeps
   * the keys of channels that were removed. Undefined while the app is locked.
   */
  setAddresses(keys: AddressKeys | undefined) {
    const { radio } = this.sync.config ?? {};
    const on = new Set(radio ? channelList(radio).map(row => row.id) : []);
    this.#addresses.want(
      keys && { ...keys, channels: keys.channels.filter(row => on.has(row.channel)) },
    );
  }
  /** Whether the radio has every address key, so nothing fails or is missed for want of one. */
  get addressesReady() {
    return !this.supportsAddresses || this.#addresses.ready;
  }
  /** Why a message to a private channel has to wait a moment. */
  addressBlock(destination: string, channel: number) {
    return this.sync.state !== 'ready' ||
      !channel ||
      !this.supportsAddresses ||
      this.#addresses.holds(destination, channel)
      ? undefined
      : 'Getting the radio ready for this channel…';
  }
  /** The radio can say which radios a private message went through (D86). */
  get supportsRoutePaths() {
    return !!((this.capabilities?.features ?? 0) & 8388608);
  }
  /** The radio can take a new random ID, or erase itself (D78). It restarts afterwards. */
  get supportsReset() {
    return !!((this.capabilities?.features ?? 0) & 4194304);
  }
  resetDevice(action: 'new-id' | 'erase', now: number) {
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now) || !this.supportsReset)
      throw new Error('Update the radio firmware to do this.');
    this.resetState = undefined;
    this.#send({
      type: 'deviceReset',
      link: this.#link,
      boot: this.sync.boot!,
      request: ++this.#resetPending,
      action: action === 'new-id' ? 1 : 2,
    });
  }
  /** The radio takes new firmware over this connection, whether that is Bluetooth or USB (D91). */
  get supportsUpdates() {
    return !!((this.capabilities?.features ?? 0) & UPDATE_FEATURE);
  }
  startUpdate(image: FirmwareImage, now: number) {
    this.#updateContext(now);
    this.firmwareUpdate.start(
      image,
      { device: this.device!, firmware: this.capabilities!.firmware ?? '' },
      now,
    );
    this.#tickUpdate(now);
  }
  cancelUpdate(now: number) {
    this.#time(now);
    const request = this.firmwareUpdate.cancel(now);
    if (request && this.sync.state === 'ready') this.#sendUpdate(request);
  }
  /** Lets paired phones update this radio without a press of its button, or not. */
  allowUpdates(on: boolean, now: number) {
    this.#updateContext(now);
    this.#sendUpdate(this.firmwareUpdate.allow(on, now));
  }
  #updateContext(now: number) {
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now) || this.writeBlockReason || !this.supportsUpdates)
      throw new Error(this.writeBlockReason ?? 'Update this radio over USB first.');
  }
  #tickUpdate(now: number) {
    const link =
      this.sync.state === 'ready' && this.supportsUpdates
        ? { device: this.device!, firmware: this.capabilities!.firmware ?? '' }
        : undefined;
    for (const item of this.firmwareUpdate.tick(now, link)) this.#sendUpdate(item);
  }
  #sendUpdate(item: UpdateOutput) {
    if (item instanceof Uint8Array) this.#outgoing.push(item);
    else this.#send({ ...item, link: this.#link, boot: this.sync.boot! });
  }
  /** Opens the device's pairing window. The device accepts this over USB only (D47). */
  openPairing(now: number) {
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now) || !this.supportsPairing)
      throw new Error('Bluetooth pairing is unavailable');
    this.#pairingWatched = true;
    this.#sendPairing(1, now);
  }
  /** Polls the pairing state once a second while something is showing it. */
  watchPairing(active: boolean) {
    this.#pairingWatched = active;
    if (!active && this.pairing?.passkey !== undefined) this.pairing = undefined;
  }
  #sendPairing(open: 0 | 1, now: number) {
    this.#pairingPending = ++this.#pairingRequest;
    this.#pairingDeadline = now + 2000;
    this.#send({
      type: 'pairingRequest',
      link: this.#link,
      boot: this.sync.boot!,
      request: this.#pairingPending,
      open,
    });
  }
  get supportsChannelIds() {
    return this.capabilities?.channelIdVersion === 1 && !!(this.capabilities.features & 1024);
  }
  /** Transmit power is low, medium or high rather than a dBm value. */
  get supportsTxLevels() {
    return !!(this.capabilities && this.capabilities.features & 2048);
  }
  get supportsTxBoost() {
    return this.supportsTxLevels && !!(this.capabilities!.features & 4096);
  }
  /** The radio preset can be chosen. Other boards only have US915_LAB1. */
  get supportsPresets() {
    return !!((this.capabilities?.features ?? 0) & 262144);
  }
  /** The board can time a round trip to one node and report how each side heard the other. */
  get supportsLinkTests() {
    return !!((this.capabilities?.features ?? 0) & 524288);
  }
  /** Sends one test to one node. Results appear in `linkTests.last`. */
  startLinkTest(destination: string, now: number, detail = false) {
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now) || this.writeBlockReason || !this.supportsLinkTests)
      throw new Error(this.writeBlockReason ?? 'Update the device firmware to test the link');
    const packet = this.linkTests.start(
      { device: this.device!, boot: this.sync.boot!, session: this.sync.session },
      destination,
      now,
      detail && this.supportsRepeater,
    );
    this.#send({ ...packet, link: this.#link });
    return packet.id;
  }
  /** The board can be set as a repeater, and can ask another repeater how it is doing (D90). */
  get supportsRepeater() {
    return this.supportsLinkTests && !!(this.capabilities!.features & 16777216);
  }
  get supportsScreen() {
    return this.capabilities?.screenVersion === 1 && !!(this.capabilities.features & 512);
  }
  get supportsLed() {
    return !!((this.capabilities?.features ?? 0) & 131072);
  }
  /** Public can also use Meshtastic's and MeshCore's public channels (D75). */
  get supportsOtherNetworks() {
    return !!((this.capabilities?.features ?? 0) & 1048576);
  }
  get supportsDiscovery() {
    return (
      this.capabilities?.discoveryVersion === 1 &&
      this.capabilities.nodeCapacity === 32 &&
      !!(this.capabilities.features & 128)
    );
  }
  discover(now: number) {
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now) || this.writeBlockReason || !this.supportsDiscovery)
      throw new Error(this.writeBlockReason ?? 'Discovery unavailable');
    const packet = this.discovery.start(
      { device: this.device!, boot: this.sync.boot!, session: this.sync.session },
      now,
    );
    this.#checkpoint(true);
    this.#send({ ...packet, link: this.#link });
    return packet.id;
  }
  recoverDiscovery(now: number) {
    if (!this.supportsDiscovery) throw new Error('Discovery queries unavailable');
    this.#time(now);
    this.sync.mutationContext();
    if (this.#expired(now)) return false;
    const packet = this.discovery.recover(
      { device: this.device!, boot: this.sync.boot!, session: this.sync.session },
      now,
    );
    if (packet) this.#send({ ...packet, link: this.#link });
    return !!packet;
  }

  get messageBlockReason() {
    if (this.writeBlockReason) return this.writeBlockReason;
    const c = this.capabilities;
    return !c ||
      !(c.features & 8) ||
      c.messageVersion !== 1 ||
      c.maxMessageBytes !== 1024 ||
      !c.messageCapacity
      ? 'device does not support safe message upload'
      : undefined;
  }
  sendMessage(text: string, destination: string, channel: number, now: number) {
    this.#time(now);
    if (this.#expired(now)) throw new Error('connection timed out');
    if (this.messageBlockReason) throw new Error(this.messageBlockReason);
    const packet = this.messaging.send(text, destination, channel, this.device!, now);
    this.#checkpoint(true);
    this.#send({ ...packet, link: this.#link });
    return packet.id;
  }
  sendMessagePayload(
    payload: Uint8Array,
    destination: string,
    channel: number,
    now: number,
    open = false,
    trace = false,
  ) {
    this.#time(now);
    if (this.#expired(now)) throw new Error('connection timed out');
    if (this.messageBlockReason) throw new Error(this.messageBlockReason);
    const packet = this.messaging.sendPayload(
      payload,
      destination,
      channel,
      this.device!,
      now,
      open && this.supportsAddresses,
      trace && this.supportsRoutePaths,
    );
    this.#checkpoint(true);
    this.#send({ ...packet, link: this.#link });
    return packet.id;
  }
  /** For the hardware test tools only. See `Messaging.sendOpenForTest`. */
  sendOpenForTest(body: string | Uint8Array, destination: string, channel: number, now: number) {
    this.#time(now);
    if (this.#expired(now)) throw new Error('connection timed out');
    if (this.messageBlockReason) throw new Error(this.messageBlockReason);
    const packet = this.messaging.sendOpenForTest(body, destination, channel, this.device!, now);
    this.#checkpoint(true);
    this.#send({ ...packet, link: this.#link });
    return packet.id;
  }
  recoverMessage(id: string, now: number) {
    if (
      !this.capabilities ||
      !(this.capabilities.features & 8) ||
      this.capabilities.messageVersion !== 1
    )
      throw new Error('device does not support message queries');
    this.#time(now);
    if (this.#expired(now)) throw new Error('connection timed out');
    const query = this.messaging.recover(id, this.device!, now);
    if (query) this.#send({ ...query, link: this.#link });
    return !!query;
  }

  get radioBlockReason() {
    if (this.writeBlockReason) return this.writeBlockReason;
    const c = this.capabilities;
    if (!c || !(c.features & 16) || c.radioSchema !== 1 || c.maxChannels !== 8)
      return 'device does not support radio configuration v1';
    return this.supportsChannelIds && this.supportsTxLevels
      ? undefined
      : 'update the device firmware to change channels or radio settings';
  }

  configure(config: Config, now: number) {
    this.#time(now);
    if (this.#expired(now)) throw new Error('connection timed out');
    this.sync.mutationContext();
    const blocked = this.writeBlockReason;
    if (blocked) throw new Error(blocked);
    if (config.position && (!this.supportsPosition || !validPosition(config.position)))
      throw new Error('unsupported or invalid position settings');
    if (config.screen && (!this.supportsScreen || !validScreen(config.screen)))
      throw new Error('unsupported or invalid screen settings');
    if (config.led !== undefined && (!this.supportsLed || typeof config.led !== 'boolean'))
      throw new Error('unsupported or invalid LED setting');
    if (
      config.otherNetworks !== undefined &&
      (!this.supportsOtherNetworks || typeof config.otherNetworks !== 'boolean')
    )
      throw new Error('unsupported or invalid other networks setting');
    if (
      config.repeater !== undefined &&
      (!this.supportsRepeater ||
        typeof config.repeater !== 'boolean' ||
        (config.repeater && config.region !== 'US'))
    )
      throw new Error('unsupported or invalid repeater setting');
    if (config.discovery && (!this.supportsDiscovery || !validDiscovery(config.discovery)))
      throw new Error('unsupported or invalid discovery settings');
    if (config.radio && (this.radioBlockReason || !validRadio(config.radio, config.region)))
      throw new Error(this.radioBlockReason || 'invalid radio/channel settings');
    if (config.radio?.boost && !this.supportsTxBoost)
      throw new Error('this device has no transmit boost');
    if (config.radio && config.radio.preset !== 'US915_LAB1' && !this.supportsPresets)
      throw new Error('update the device firmware to use this radio preset');
    const regionMask = { UNSET: 1, US: 2, EU: 4 }[config.region];
    if (!regionMask || !(this.capabilities!.regions & regionMask))
      throw new Error('device does not support this region');
    if (new TextEncoder().encode(config.label).length > this.capabilities!.maxLabelBytes) {
      throw new Error('label exceeds device limit');
    }
    // Validate before retaining the command, including runtime callers without TS checks.
    encodeMessage({
      type: 'configure',
      link: this.#link,
      boot: this.sync.boot!,
      id: 'validation:1',
      expectedRevision: this.sync.revision,
      region: config.region,
      label: config.label,
      ...positionFields(config.position),
      ...discoveryFields(config.discovery),
      ...radioFields(config.radio),
      ...screenFields(config.screen),
      ...ledFields(config.led),
      ...otherNetworksFields(config.otherNetworks),
      ...repeaterFields(config.repeater),
    } as Message);
    const command = this.commands.submit(config, now);
    this.#commandDevices.set(command.id, this.device!);
    this.#checkpoint(true);
    this.#sendCommand(command);
    return command.id;
  }

  recover(id: string, now: number) {
    this.#time(now);
    if (this.#expired(now)) throw new Error('connection timed out');
    if (this.#commandDevices.get(id) !== this.device)
      throw new Error('command belongs to another device');
    if (!this.capabilities || !(this.capabilities.features & 2))
      throw new Error('device does not support result queries');
    const query = this.commands.recover(id);
    if (query) this.#send({ type: 'query', link: this.#link, ...query });
    return !!query;
  }

  forget(id: string) {
    this.commands.forget(id);
    this.#commandDevices.delete(id);
    this.#checkpoint();
  }

  open(link: string, now: number) {
    this.#time(now);
    // Bound remembered generations; adapters should create a new manager before exhaustion.
    if (this.#usedLinks.size >= 1024 || this.#usedLinks.has(link))
      throw new Error('use a fresh link identity');
    const hello = encodeFrame(
      encodeMessage({
        type: 'hello',
        link,
        minVersion: 1,
        maxVersion: 1,
        owner: this.commands.incarnation,
        // Bit 0 asks for inbox alerts, and bit 1 says this agent handles unknown message payloads.
        agentFeatures: 3,
      }),
    );
    this.close();
    this.#usedLinks.add(link);
    this.#link = link;
    const session = this.sync.connect();
    this.error = undefined;
    this.device = undefined;
    this.capabilities = undefined;
    this.#radioRequest = this.#radioPending = this.#nextRadio = this.#radioTimeouts = 0;
    this.radioInfo = undefined;
    this.radioError = undefined;
    this.#clearPairing();
    this.#addresses.reset();
    this.resetState = undefined;
    this.#resetPending = 0;
    this.#request = 0;
    this.#ping = 0;
    this.#awaitingPong = false;
    this.#deadline = now + 5000;
    this.#nextHello = now + 500;
    this.#hello = hello;
    this.#outgoing.push(Uint8Array.of(0), hello);
    return session;
  }

  #clearPairing() {
    this.pairing = undefined;
    this.#pairingWatched = false;
    this.#pairingRequest = this.#pairingPending = this.#nextPairing = 0;
  }

  close(reason?: string) {
    this.firmwareUpdate.lost();
    this.#clearPairing();
    this.#clearNetwork();
    this.sync.disconnect();
    this.commands.tick(this.#now);
    this.inbox.tick(this.#now);
    this.radioInfo = undefined;
    this.radioError = undefined;
    this.discovery.tick(this.#now);
    this.linkTests.tick(this.#now);
    this.messaging.tick(this.#now); // Disconnect immediately makes pending outcomes uncertain.
    this.#decoder.reset();
    this.#outgoing = [];
    this.error = reason;
    this.device = undefined;
    this.capabilities = undefined;
    this.#checkpoint();
  }

  receive(session: number, bytes: Uint8Array, now: number) {
    if (session !== this.sync.session || this.sync.state === 'disconnected') return;
    this.#time(now);
    if (this.#expired(now)) return;
    this.#decoder.feed(bytes, payload => {
      if (session !== this.sync.session) return;
      let message: Message;
      try {
        message = decodeMessage(payload);
      } catch {
        return;
      }
      if (message.link !== this.#link) return;
      this.#dispatch(message);
    });
    this.#checkpoint();
  }

  tick(now: number) {
    this.#time(now);
    if (this.#expired(now)) return;
    if (this.sync.state === 'negotiating' && now >= this.#nextHello) {
      this.#nextHello = now + 500;
      // Retry only discovery: USB open may reset the board and lose the first hello.
      // Do not accumulate retries behind a stalled writer or extend the deadline.
      if (this.#outgoing.length === 0) {
        const frame = new Uint8Array(this.#hello.length + 1);
        frame.set(this.#hello, 1);
        this.#outgoing.push(frame);
      }
    }
    for (const retry of this.commands.tick(now)) this.#sendCommand(retry);
    for (const packet of this.messaging.tick(now, this.device))
      this.#send({ ...packet, link: this.#link });
    const inbox =
      this.capabilities?.inboxVersion !== undefined &&
      this.capabilities.inboxVersion >= 1 &&
      this.capabilities.inboxVersion <= 2 &&
      this.capabilities.inboxCapacity &&
      this.capabilities.features & 64;
    const request = this.inbox.tick(
      now,
      inbox && this.sync.state === 'ready'
        ? { device: this.device!, boot: this.sync.boot!, session: this.sync.session }
        : undefined,
    );
    if (request) this.#send({ ...request, link: this.#link });
    const discovery =
      this.supportsDiscovery && this.sync.state === 'ready'
        ? { device: this.device!, boot: this.sync.boot!, session: this.sync.session }
        : undefined;
    for (const packet of this.discovery.tick(now, discovery))
      this.#send({ ...packet, link: this.#link });
    const linkTest = this.linkTests.tick(
      now,
      this.supportsLinkTests && this.sync.state === 'ready'
        ? { device: this.device!, boot: this.sync.boot!, session: this.sync.session }
        : undefined,
    );
    if (linkTest) this.#send({ ...linkTest, link: this.#link });
    this.#checkpoint();
    this.#tickUpdate(now);
    if (this.sync.state !== 'ready') return;
    if (this.capabilities && this.capabilities.features & 32 && this.#radioTimeouts < 3) {
      if (this.#radioPending && now >= this.#radioDeadline) {
        this.#radioPending = 0;
        this.radioInfo = undefined;
        this.radioError = 'radio diagnostics timed out';
        this.#radioTimeouts++;
        this.#nextRadio = now + 1000;
      }
      if (!this.#radioPending && this.#radioTimeouts < 3 && now >= this.#nextRadio) {
        if (this.#radioRequest === 0xffffffff) {
          this.#radioTimeouts = 3;
          this.radioError = 'radio request sequence exhausted';
        } else {
          this.#radioPending = ++this.#radioRequest;
          this.#radioDeadline = now + 2000;
          this.#send({
            type: 'radioQuery',
            link: this.#link,
            boot: this.sync.boot!,
            request: this.#radioPending,
          });
        }
      }
    }
    if (this.supportsAddresses) {
      const load = this.#addresses.tick(now);
      if (load) this.#send({ ...load, link: this.#link, boot: this.sync.boot! });
    }
    if (this.supportsNetwork) {
      if (this.#networkPending && now >= this.#networkDeadline) this.#networkPending = 0;
      if (!this.#networkPending && now >= this.#nextNetwork) {
        this.#networkPending = ++this.#networkRequest;
        this.#networkDeadline = now + 3000;
        this.#nextNetwork = now + 3000;
        this.#send({
          type: 'networkQuery',
          link: this.#link,
          boot: this.sync.boot!,
          request: this.#networkPending,
        });
      }
    }
    if (this.#pairingWatched && this.supportsPairing) {
      if (this.#pairingPending && now >= this.#pairingDeadline) {
        this.#pairingPending = 0;
        this.pairing = undefined; // Never leave an old passkey showing.
      }
      if (!this.#pairingPending && now >= this.#nextPairing) this.#sendPairing(0, now);
    }
    if (!this.#awaitingPong && now >= this.#nextPing) {
      this.#ping++;
      this.#awaitingPong = true;
      this.#deadline = now + 5000;
      this.#send({ type: 'ping', link: this.#link, request: this.#ping });
    }
  }

  drain() {
    const frames = this.#outgoing;
    this.#outgoing = [];
    return frames;
  }

  #dispatch(message: Message) {
    if (message.type === 'discoveryStatus' || message.type === 'nodeReply') {
      this.discovery.receive(this.sync.session, message, this.#now);
      return;
    }
    if (message.type === 'linkTestStatus') {
      this.linkTests.receive(this.sync.session, message, this.#now);
      return;
    }
    if (message.type === 'radioStatus') {
      if (
        this.#radioPending !== 0 &&
        message.boot === this.sync.boot &&
        message.request === this.#radioPending &&
        message.revision === this.sync.revision
      ) {
        this.radioInfo = message;
        this.#radioPending = this.#radioTimeouts = 0;
        this.radioError = undefined;
        this.#nextRadio = this.#now + 2000;
      }
      return;
    }
    if (message.type === 'inboxChanged') {
      if (message.boot === this.sync.boot) {
        this.inboxAlerts++;
        this.inbox.wake(this.#now);
      }
      return;
    }
    if (message.type === 'addressStatus') {
      if (message.boot !== this.sync.boot) return;
      this.#addresses.receive(message, this.#now);
      // The next one goes at once, or a full list would take several seconds.
      const load = this.sync.state === 'ready' ? this.#addresses.tick(this.#now) : undefined;
      if (load) this.#send({ ...load, link: this.#link, boot: this.sync.boot! });
      return;
    }
    if (message.type === 'updateStatus') {
      if (message.boot === this.sync.boot && this.sync.state === 'ready') {
        this.firmwareUpdate.receive(message, this.#now);
        this.#tickUpdate(this.#now);
      }
      return;
    }
    if (message.type === 'deviceResetStatus') {
      if (message.boot === this.sync.boot && message.request === this.#resetPending)
        this.resetState = message.state;
      return;
    }
    if (message.type === 'networkStatus') {
      if (message.boot === this.sync.boot && message.request === this.#networkPending) {
        this.network = message;
        this.#networkPending = 0;
        this.#nextNetwork = this.#now + 10000;
      }
      return;
    }
    if (message.type === 'pairingStatus') {
      if (
        this.#pairingWatched &&
        message.boot === this.sync.boot &&
        message.request === this.#pairingPending
      ) {
        this.pairing = message;
        this.#pairingPending = 0;
        this.#nextPairing = this.#now + 1000;
      }
      return;
    }
    if (
      message.type === 'inboxHead' ||
      message.type === 'inboxItem' ||
      message.type === 'inboxMissing'
    ) {
      if (this.sync.state === 'ready') this.inbox.receive(this.sync.session, message, this.#now);
      return;
    }
    if (message.type === 'messageStatus') {
      const next = this.messaging.receive(this.sync.session, message, this.#now);
      if (next) this.#send({ ...next, link: this.#link });
      return;
    }
    if (
      message.type === 'error' &&
      (this.sync.state === 'negotiating' || message.boot === this.sync.boot)
    ) {
      this.close(
        message.code === 'storage-unavailable'
          ? 'device storage unavailable; recovery required'
          : `device error: ${message.code}`,
      );
      return;
    }
    if (message.type === 'welcome' && this.sync.state === 'negotiating') {
      this.#outgoing = []; // Retire any unsent discovery retry before synchronization.
      this.device = message.device;
      this.capabilities = capabilities(message);
      const compatible = this.sync.hello(
        this.sync.session,
        message.boot,
        message.minVersion,
        message.maxVersion,
      );
      if (!compatible) {
        this.#outgoing = [];
        return;
      }
      this.#deadline = this.#now + 5000;
    } else if (message.type === 'snapshot' || message.type === 'event') {
      if (message.boot !== this.sync.boot) return;
      let position, screen, led, otherNetworks, repeater;
      try {
        if (this.supportsPosition) position = readPosition(message);
      } catch {
        this.close('invalid-position-settings');
        return;
      }
      try {
        if (this.supportsScreen) screen = readScreen(message);
      } catch {
        this.close('invalid-screen-settings');
        return;
      }
      try {
        if (this.supportsLed) led = readLed(message);
      } catch {
        this.close('invalid-led-setting');
        return;
      }
      try {
        if (this.supportsOtherNetworks) otherNetworks = readOtherNetworks(message);
      } catch {
        this.close('invalid-other-networks-setting');
        return;
      }
      try {
        if (this.supportsRepeater) repeater = readRepeater(message);
      } catch {
        this.close('invalid-repeater-setting');
        return;
      }
      const value = {
        ...message,
        session: this.sync.session,
        config: {
          region: message.region,
          label: message.label,
          ...(position ? { position } : {}),
          ...(screen ? { screen } : {}),
          ...(led !== undefined ? { led } : {}),
          ...(otherNetworks !== undefined ? { otherNetworks } : {}),
          ...(repeater !== undefined ? { repeater } : {}),
          ...(message.beacon !== undefined &&
          message.respond !== undefined &&
          message.beaconInterval !== undefined &&
          message.beacon <= 1 &&
          message.respond <= 1 &&
          message.beaconInterval >= 60 &&
          message.beaconInterval <= 3600
            ? {
                discovery: {
                  beacon: !!message.beacon,
                  respond: !!message.respond,
                  interval: message.beaconInterval,
                },
              }
            : {}),
          ...(message.radioMode !== undefined &&
          message.txLevel !== undefined &&
          message.relay !== undefined &&
          message.channels !== undefined &&
          isRadioPreset(message.preset) &&
          message.relay <= 1 &&
          (!this.supportsTxLevels || (message.txLevel <= 2 && (message.txBoost ?? 0) <= 1))
            ? {
                radio: {
                  mode: message.radioMode,
                  // Older firmware sends dBm here; its radio settings are read-only anyway.
                  level: this.supportsTxLevels ? TX_LEVELS[message.txLevel] : DEFAULT_TX_LEVEL,
                  boost: message.txBoost === 1,
                  relay: message.relay === 1,
                  channels: message.channels,
                  // Firmware without channel IDs uses slot numbers on air (D45).
                  channelIds: message.channelIds ?? legacyChannelIds(message.channels),
                  preset: message.preset,
                },
              }
            : {}),
        },
      };
      const wasReady = this.sync.state === 'ready';
      if (message.type === 'snapshot') this.sync.snapshot({ ...value, request: message.request });
      else this.sync.event(value);
      if (this.sync.state === 'ready' && !wasReady) {
        this.#awaitingPong = false;
        this.#nextPing = this.#now + 2000;
        this.#deadline = this.#now + 7000;
      } else if (wasReady && this.sync.state === 'synchronizing') {
        this.#deadline = this.#now + 5000;
        this.#awaitingPong = false;
      }
    } else if (message.type === 'result') {
      if (
        !this.device ||
        !this.#commandDevices.has(message.id) ||
        this.#commandDevices.get(message.id) !== this.device
      )
        return;
      const accepted = this.commands.receive(this.sync.session, message);
      // A receipt does not carry authoritative config. Reconcile even if its event was lost.
      const outcome = this.commands.status(message.id).outcome;
      if (accepted && this.sync.state === 'ready' && ['committed', 'conflict'].includes(outcome)) {
        this.sync.resynchronize();
        this.#deadline = this.#now + 5000;
        this.#awaitingPong = false;
      }
    } else if (
      message.type === 'pong' &&
      this.sync.state === 'ready' &&
      this.#awaitingPong &&
      message.request === this.#ping
    ) {
      if (message.boot !== this.sync.boot) {
        this.close('device rebooted; reconnect required');
        return;
      }
      this.#awaitingPong = false;
      this.#nextPing = this.#now + 2000;
      this.#deadline = this.#now + 7000;
    }
    if (this.sync.state === 'synchronizing' && this.sync.snapshotRequest !== this.#request) {
      this.commands.tick(this.#now);
      this.messaging.tick(this.#now, this.device);
      this.radioInfo = undefined;
      this.#radioPending = 0;
      this.#nextRadio = this.#now;
      this.#request = this.sync.snapshotRequest;
      this.#send({
        type: 'sync',
        link: this.#link,
        boot: this.sync.boot!,
        request: this.#request,
        // Boards have no clock, and MeshCore's messages carry the time.
        ...(this.supportsOtherNetworks ? { time: Math.floor(Date.now() / 1000) } : {}),
      });
    }
  }

  #sendCommand(command: ConfigCommand) {
    this.#send({
      type: 'configure',
      link: this.#link,
      boot: command.boot,
      id: command.id,
      expectedRevision: command.expectedRevision,
      region: command.config.region,
      label: command.config.label,
      ...positionFields(command.config.position),
      ...discoveryFields(command.config.discovery),
      ...radioFields(command.config.radio),
      ...screenFields(command.config.screen),
      ...ledFields(command.config.led),
      ...otherNetworksFields(command.config.otherNetworks),
      ...repeaterFields(command.config.repeater),
    } as Message);
  }

  #send(message: Message) {
    if (this.#outgoing.length >= 8) {
      this.close('outgoing queue full');
      return;
    }
    this.#outgoing.push(encodeFrame(encodeMessage(message)));
  }

  #expired(now: number) {
    // A ready link with no ping outstanding has not been asked anything, so silence means nothing.
    // Being past the deadline then only says the caller's timer was late, as in a hidden browser
    // tab, where timers run about once a minute. The next tick sends the ping that settles it.
    if (this.sync.state === 'ready' && !this.#awaitingPong) return false;
    if (
      ['negotiating', 'synchronizing', 'ready'].includes(this.sync.state) &&
      now >= this.#deadline
    ) {
      this.close('connection timed out');
      return true;
    }
    return false;
  }

  #time(now: number) {
    if (!Number.isSafeInteger(now) || now < this.#now) throw new Error('invalid monotonic clock');
    this.#now = now;
  }
}
