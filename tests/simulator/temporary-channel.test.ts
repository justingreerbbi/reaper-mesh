import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  channelList,
  withChannel,
  type RadioConfig,
} from '../../packages/protocol/radio-config.ts';
import { addTemporary, removeTemporary, temporaryChannel } from '../../tools/temporary-channel.ts';

const radio = (names: string[]): RadioConfig =>
  names.reduce((config, name, index) => withChannel(config, index + 1, name, 0x1000 + index), {
    mode: 'mesh',
    level: 'low',
    boost: false,
    relay: false,
    channels: 'Public|||||||',
    channelIds: new Array(8).fill('00000000').join('|'),
    preset: 'US915_LONG1',
  } as RadioConfig);

test('a hardware check adds its own channel and removes only that one', () => {
  const boards = [radio([]), radio(['Team', 'Ridge'])];
  const channel = temporaryChannel(boards);
  for (const before of boards) {
    const during = addTemporary(before, channel);
    assert.deepEqual(
      channelList(during).filter(row => row.id !== channel.id),
      channelList(before),
    );
    assert.deepEqual(removeTemporary(during, channel), before);
    assert.equal(removeTemporary(before, channel), undefined);
  }
});

test('a hardware check refuses a board with no free channel', () => {
  const full = radio(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  assert.throws(() => temporaryChannel([radio([]), full]), /free channel/);
});
