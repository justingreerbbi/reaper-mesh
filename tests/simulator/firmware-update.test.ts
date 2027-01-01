// Updating a radio over the connection the app already has (D91).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  canInstall,
  offerText,
  publishedFirmware,
  updateProblem,
  updateView,
} from '../../agents/web/update-words.ts';
import { imageProblem, type FirmwareImage } from '../../packages/agent-core/firmware-update.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import {
  compareFirmware,
  firmwareBlock,
  firmwareVersion,
  readFirmwareBlock,
  readFirmwareName,
} from '../../packages/protocol/firmware-update.ts';
import { FrameDecoder } from '../../packages/protocol/framing.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';

const until = async (done: () => boolean) => {
  for (let i = 0; i < 1000 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(done());
};
function image(size = 20500, board = 'heltec-v3', version = '9.1.0'): FirmwareImage {
  const firmware = `heltec-reaper-mesh-v${version}`;
  const data = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) & 255);
  data.set(new TextEncoder().encode(`\x01reaper-fw:${board}:${firmware}\x02`), 5000);
  return { board, firmware, data, sha256: createHash('sha256').update(data).digest('hex') };
}
async function radio() {
  const device = new FieldDevice({ pace: 0, scenario: false });
  let links = 0;
  const adapter = new SerialAdapter();
  const connect = async () => {
    await until(() => !adapter.active);
    await adapter.connect(device.createPort(), `link-${++links}`);
    await until(() => adapter.connection.sync.state === 'ready');
  };
  await connect();
  const { connection } = adapter;
  return {
    device,
    adapter,
    connection,
    connect,
    phase: () => connection.firmwareUpdate.job?.phase,
  };
}

test('a radio takes new firmware, restarts and says what it runs', async () => {
  const { device, adapter, connection, connect, phase } = await radio();
  assert.ok(connection.supportsUpdates);
  device.updater.approve();
  adapter.startUpdate(image());
  assert.throws(() => adapter.startUpdate(image()), /already running/);
  await until(() => phase() === 'restarting');
  assert.equal(connection.firmwareUpdate.job!.received, 20500);
  await until(() => !adapter.active);
  assert.equal(phase(), 'restarting');
  await connect();
  await until(() => phase() === 'done');
  assert.equal(connection.capabilities!.firmware, 'heltec-reaper-mesh-v9.1.0');
  // It is over, so the next one may start.
  device.updater.approve();
  adapter.startUpdate(image(3000 + 5000, 'heltec-v3', '9.2.0'));
  await until(() => phase() === 'restarting');
  await adapter.disconnect();
});

test('an update waits for the button, and can be stopped there', async () => {
  const { device, adapter, connection, phase } = await radio();
  device.updater.buttonAfterMs = 1e9;
  adapter.startUpdate(image());
  await until(() => phase() === 'button');
  assert.equal(device.updater.state, 'idle');
  adapter.cancelUpdate();
  assert.equal(connection.firmwareUpdate.job, undefined);
  adapter.startUpdate(image());
  await until(() => phase() === 'button');
  device.updater.approve();
  await until(() => phase() === 'restarting');
  await adapter.disconnect();
});

test('a dropped link carries on from where it was', async () => {
  const { device, adapter, connection, connect, phase } = await radio();
  device.updater.approve();
  const offsets: number[] = [];
  const block = device.updater.block.bind(device.updater);
  let dropped = false;
  device.updater.block = payload => {
    const read = readFirmwareBlock(payload);
    if (!read) return undefined;
    offsets.push(read.offset);
    if (read.offset === 8192 && !dropped) {
      dropped = true;
      device.drop();
      return undefined;
    }
    return block(payload);
  };
  adapter.startUpdate(image());
  await until(() => !adapter.active);
  assert.equal(phase(), 'waiting');
  assert.ok(connection.firmwareUpdate.active);
  device.updater.buttonAfterMs = 1e9;
  await connect();
  await until(() => phase() === 'restarting');
  // Nothing before the last confirmed block was sent again.
  assert.equal(offsets.filter(offset => offset === 0).length, 1);
  assert.ok(offsets.filter(offset => offset === 8192).length >= 2);
  await adapter.disconnect();
});

test('firmware that does not start is reported, not called done', async () => {
  const { device, adapter, connection, connect, phase } = await radio();
  device.updater.approve();
  device.updater.broken = true;
  adapter.startUpdate(image());
  await until(() => !adapter.active);
  await connect();
  await until(() => phase() === 'failed');
  assert.equal(connection.firmwareUpdate.job!.reason, 'went-back');
  assert.match(updateView(connection.firmwareUpdate.job)!.text, /went back/);
  await adapter.disconnect();
});

test('another radio never gets the rest of an update', async () => {
  const { device, adapter, connection, phase } = await radio();
  device.updater.buttonAfterMs = 1e9;
  adapter.startUpdate(image());
  await until(() => phase() === 'button');
  device.drop();
  await until(() => !adapter.active);
  const other = new FieldDevice({ pace: 0, scenario: false, id: 'node-00000000a1b2c3d5' });
  other.updater.approve();
  await adapter.connect(other.createPort(), 'link-other');
  await until(() => connection.sync.state === 'ready');
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(phase(), 'waiting');
  assert.equal(other.updater.state, 'idle');
  await adapter.disconnect();
});

test('the radio refuses firmware for another board, and the app says so first', async () => {
  const { device, adapter, connection, phase } = await radio();
  device.updater.approve();
  const wrong = image(8000, 'tbeam-v12');
  assert.equal(imageProblem(wrong, 'heltec-v3', 'heltec-reaper-mesh-v0.19.0'), 'wrong-board');
  assert.equal(
    imageProblem(image(8000, 'heltec-v3', '0.18.0'), 'heltec-v3', 'heltec-reaper-mesh-v0.19.0'),
    'older-firmware',
  );
  assert.equal(imageProblem(image(), 'heltec-v3', 'heltec-reaper-mesh-v9.1.0'), undefined);
  adapter.startUpdate(wrong);
  await until(() => phase() === 'failed');
  assert.match(updateView(connection.firmwareUpdate.job)!.text, /another kind of radio/);
  await adapter.disconnect();
});

test('updates without the button have to be allowed first', async () => {
  const { device, adapter, connection, phase } = await radio();
  device.updater.buttonAfterMs = 1e9;
  adapter.allowUpdates(true);
  await until(() => connection.firmwareUpdate.status?.reason === 'needs-button');
  assert.equal(device.updater.allowed, false);
  device.updater.approve();
  adapter.allowUpdates(true);
  await until(() => connection.firmwareUpdate.status?.allowed === 1);
  adapter.startUpdate(image());
  await until(() => phase() === 'restarting');
  await adapter.disconnect();
});

test('a lost block is sent again, and a silent radio ends the update', () => {
  const sent: number[] = [];
  const job = image(5000 + 1000);
  // Driven by hand, without a radio, so time can be skipped.
  return import('../../packages/agent-core/firmware-update.ts').then(({ FirmwareUpdate }) => {
    const update = new FirmwareUpdate();
    const link = { device: 'node-1', firmware: 'heltec-reaper-mesh-v0.19.0' };
    const status = {
      type: 'updateStatus',
      link: 'l',
      boot: 'b',
      state: 'receiving',
      size: 6000,
      blockBytes: 1024,
      board: 'heltec-v3',
      allowed: 0,
      approved: 9,
    } as const;
    const blocks = (now: number) =>
      update.tick(now, link).map(item => {
        assert.ok(item instanceof Uint8Array);
        let offset = -1;
        new FrameDecoder().feed(item, payload => (offset = readFirmwareBlock(payload)!.offset));
        sent.push(offset);
        return offset;
      });
    update.start(job, link, 0);
    const [begin] = update.tick(0, link) as { action: number; request: number }[];
    assert.equal(begin.action, 1);
    update.receive({ ...status, request: begin.request, received: 0 }, 10);
    assert.deepEqual(blocks(10), [0, 1024, 2048]);
    assert.deepEqual(blocks(20), []);
    update.receive({ ...status, request: 0, received: 1024 }, 30);
    assert.deepEqual(blocks(30), [3072]);
    // The second block never arrived.
    update.receive({ ...status, request: 0, received: 1024 }, 40);
    assert.deepEqual(blocks(1000), []);
    assert.deepEqual(blocks(4100), [1024, 2048, 3072]);
    for (let now = 8200; update.job!.phase === 'sending'; now += 4100) blocks(now);
    assert.equal(update.job!.phase, 'failed');
    assert.equal(update.job!.reason, 'no-answer');
  });
});

test('an image names its board and version, and a block has the frozen layout', () => {
  assert.deepEqual(readFirmwareName(image().data), {
    board: 'heltec-v3',
    firmware: 'heltec-reaper-mesh-v9.1.0',
  });
  assert.equal(readFirmwareName(new Uint8Array(9000).fill(1)), undefined);
  assert.equal(firmwareVersion('heltec-v4-reaper-mesh-v0.19.0'), '0.19.0');
  assert.ok(compareFirmware('a-v0.19.0', 'a-v0.18.9')! > 0);
  assert.ok(compareFirmware('heltec-v4-reaper-mesh-v0.9.0', 'x-v0.10.0')! < 0);
  assert.equal(compareFirmware('simulator', 'x-v1.0.0'), undefined);
  const frame = firmwareBlock(Uint8Array.of(9, 8, 7, 6, 5), 'a1b2c3d4'.padEnd(64, '0'), 2, 2);
  const payloads: Uint8Array[] = [];
  new FrameDecoder().feed(frame, payload => payloads.push(payload));
  assert.equal(Buffer.from(payloads[0]).toString('hex'), '020102000000a1b2c3d40706');
});

test('the website list gives the one image a running board needs', () => {
  const path = (name: string) => `heltec-v4/heltec-v4-reaper-mesh-v0.19.0-abc/${name}.bin`;
  const sha256 = 'a'.repeat(64);
  const index = {
    format: 1,
    boards: [
      {
        id: 'heltec-v4',
        chip: 'ESP32-S3',
        firmware: 'heltec-v4-reaper-mesh-v0.19.0',
        images: [
          { path: path('bootloader'), offset: 0, size: 20000, sha256 },
          { path: path('app'), offset: 0x10000, size: 600000, sha256 },
        ],
      },
      {
        id: 't1000-e',
        chip: 'nRF52840',
        firmware: 't1000e-reaper-mesh-v0.19.0',
        images: [{ path: 't1000-e/x/app.bin', offset: 0x27000, size: 250000, sha256 }],
      },
    ],
  };
  const found = publishedFirmware(index, 'heltec-v4', 'https://example.test/')!;
  assert.equal(found.url, `https://example.test/${path('app')}`);
  assert.equal(found.size, 600000);
  assert.equal(publishedFirmware(index, 't1000-e')!.size, 250000);
  assert.equal(publishedFirmware(index, 'rak4631'), undefined);
  assert.throws(() => publishedFirmware({ format: 2 }, 'heltec-v4'), /damaged/);
  index.boards[0].images[1].path = '../../elsewhere.bin';
  assert.throws(() => publishedFirmware(index, 'heltec-v4'), /damaged/);
  const running = 'heltec-v4-reaper-mesh-v0.19.0';
  assert.match(offerText('heltec-v4-reaper-mesh-v0.20.0', running), /0\.20\.0 is ready/);
  assert.match(offerText(running, running), /newest/);
  assert.match(offerText('heltec-v4-reaper-mesh-v0.18.0', running), /newer firmware than/);
  assert.equal(canInstall(running, running), true);
  assert.equal(canInstall('heltec-v4-reaper-mesh-v0.18.0', running), false);
  assert.match(updateProblem('something-new'), /still runs what it had/);
});
