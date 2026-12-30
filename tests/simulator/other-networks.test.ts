import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertFor } from '../../agents/web/notifications.ts';
import {
  otherMessage,
  otherNetwork,
  otherNetworksIdle,
  otherNetworksLimit,
  usesOtherNetworks,
} from '../../agents/web/other-networks.ts';
import {
  changedSections,
  configFrom,
  draftFrom,
  rebaseDraft,
} from '../../agents/web/settings-draft.ts';
import { DEFAULT_CHANNEL_IDS, DEFAULT_CHANNELS } from '../../packages/protocol/radio-config.ts';
import type { Connection } from '../../packages/agent-core/connection.ts';

const radio = {
  mode: 'mesh',
  level: 'high',
  boost: false,
  relay: true,
  channels: DEFAULT_CHANNELS,
  channelIds: DEFAULT_CHANNEL_IDS,
  preset: 'US915_LONG1',
} as const;
const connection = (config: object, networkMode = 1) =>
  ({ sync: { config }, network: { networkMode } }) as unknown as Connection;

test('a message from another network names its sender and its network', () => {
  assert.equal(otherNetwork('meshtastic-a1b2c3d4'), 'Meshtastic');
  assert.equal(otherNetwork('meshcore-00000001'), 'MeshCore');
  assert.equal(otherNetwork('node-0000000000000001'), undefined);
  assert.equal(otherNetwork('meshcore-1'), undefined);
  assert.deepEqual(otherMessage('meshcore-00000001', 'Ann: hi: there'), {
    network: 'MeshCore',
    name: 'Ann',
    text: 'hi: there',
  });
  assert.equal(otherMessage('meshtastic-a1b2c3d4', 'odd')?.name, 'Unknown');
  assert.equal(otherMessage('node-0000000000000001', 'Ann: hi'), undefined);
});

test('notifications say which network a message came from', () => {
  const context = { channels: [{ id: 0, name: 'Public' }], nodes: [] };
  const item = { origin: 'meshtastic-a1b2c3d4', channel: 0, text: 'Hill: hello' };
  assert.equal(alertFor(item, context, 'full')?.body, 'Hill via Meshtastic: hello');
  assert.equal(alertFor(item, context, 'sender')?.body, 'New message from Hill via Meshtastic');
});

test('the reminder and limit apply only while the board is using the other networks', () => {
  assert.equal(usesOtherNetworks(connection({ otherNetworks: true, radio })), true);
  assert.equal(usesOtherNetworks(connection({ otherNetworks: false, radio })), false);
  assert.equal(usesOtherNetworks(connection({ radio })), false);
  assert.equal(usesOtherNetworks(connection({ otherNetworks: true, radio }, 2)), false);
  assert.match(
    otherNetworksIdle(connection({}), { ...radio, preset: 'US915_LAB1' })!,
    /Long range/,
  );
  assert.match(otherNetworksIdle(connection({}), { ...radio, mode: 'off' })!, /radio on/);
  assert.equal(otherNetworksLimit('Base'), 154);
  assert.equal(otherNetworksLimit('x'.repeat(64)), 126);
  assert.equal(otherNetworksLimit(''), 147);
});

test('the switch is saved with the Radio section, and only where the board has it', () => {
  const saved = draftFrom({ region: 'US', label: '', radio, otherNetworks: false }, false);
  const draft = { ...saved, otherNetworks: true };
  assert.deepEqual(changedSections(draft, saved), ['radio']);
  assert.equal(rebaseDraft(draft, saved, { ...saved, label: 'New' })?.otherNetworks, true);
  const supports = { boost: false, led: false, presets: true };
  const writable = { region: 'US', label: '', radio };
  assert.equal(
    configFrom(draft, writable, { ...supports, otherNetworks: true }).otherNetworks,
    true,
  );
  assert.equal('otherNetworks' in configFrom(draft, writable, supports), false);
});
