// A radio's ID is random and can be replaced (D78), and an announced position can be rough (D83).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPEN_PRECISION,
  followUpdate,
  openPrecision,
  setFollowsBrowser,
  setOpenPrecision,
} from '../../agents/web/position-feed.ts';
import { ConfigModel } from '../../agents/web/model.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { roundPoint } from '../../packages/protocol/private-location.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';
import { memoryStore } from './public-key.ts';

const until = async (done: () => boolean) => {
  for (let i = 0; i < 1000 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(done());
};
async function connected(options: { positionOff?: boolean } = {}) {
  const device = new FieldDevice({ pace: 0, scenario: false });
  if (options.positionOff)
    device.config = { ...device.config, shareLocation: 0, positionSource: 0 };
  const adapter = new SerialAdapter();
  await adapter.connect(device.createPort(), 'link-1');
  await until(() => adapter.connection.sync.state === 'ready');
  return { device, adapter, connection: adapter.connection };
}

test('a new ID is random and keeps the settings, and erasing clears them', async () => {
  for (const action of ['new-id', 'erase'] as const) {
    const { device, adapter, connection } = await connected();
    const before = device.id;
    const { label } = connection.sync.config!;
    adapter.resetDevice(action);
    await until(() => connection.resetState === 'ok');
    await until(() => device.id !== before);
    assert.match(device.id, /^node-[0-9a-f]{16}$/);
    assert.equal(device.config.label, action === 'erase' ? 'Reaper Mesh' : label);
    await adapter.disconnect();
  }
});

test('an open position starts rough, unless the board was sharing before there was a choice', () => {
  const store = memoryStore();
  assert.equal(openPrecision(store, 'a', { share: false }), DEFAULT_OPEN_PRECISION);
  assert.equal(openPrecision(store, 'a', undefined), DEFAULT_OPEN_PRECISION);
  assert.equal(openPrecision(store, 'a', { share: true }), 0);
  setOpenPrecision(store, 'a', 1);
  assert.equal(openPrecision(store, 'a', { share: true }), 1);
  assert.equal(openPrecision(store, 'b', { share: true }), 0);
  store.setItem('reaper-mesh.position-exact.v1', '[');
  assert.equal(openPrecision(store, 'a', undefined), DEFAULT_OPEN_PRECISION);
});

test('a board that follows this browser only ever gets the rounded place', async () => {
  const { device, adapter } = await connected({ positionOff: true });
  const store = memoryStore();
  const model = new ConfigModel(adapter);
  setFollowsBrowser(store, device.id, true);
  const home = { latitude: 39.739235, longitude: -104.99025 };
  const update = followUpdate({
    model,
    store,
    fix: { lngLat: [home.longitude, home.latitude], at: Date.now() },
    now: Date.now(),
    lastSentAt: 0,
  });
  const rough = roundPoint(home, 2);
  assert.equal(update?.position?.latitude, Math.round((rough.latitude + 90) * 1e7));
  assert.equal(update?.position?.longitude, Math.round((rough.longitude + 180) * 1e7));
  await adapter.disconnect();
});
