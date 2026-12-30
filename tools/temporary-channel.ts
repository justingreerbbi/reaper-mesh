/** A private channel for one hardware check, on both boards while it runs and then removed. */
import {
  channelList,
  newChannelId,
  withChannel,
  type RadioConfig,
} from '../packages/protocol/radio-config.ts';

const NAME = 'QaTemp';
const SLOTS = 8;

export type TemporaryChannel = Readonly<{ id: number; name: string }>;

/** A channel that none of these boards has. Throws when one has no room for it. */
export function temporaryChannel(radios: readonly RadioConfig[]): TemporaryChannel {
  const channels = radios.map(channelList);
  if (channels.some(list => list.length >= SLOTS))
    throw new Error('Each board needs one free channel for this check.');
  return { id: newChannelId(channels.flat().map(channel => channel.id)), name: NAME };
}

/** Adds the channel in the first free slot. The board's own channels stay as they are. */
export function addTemporary(radio: RadioConfig, channel: TemporaryChannel) {
  const used = channelList(radio).map(row => row.slot);
  const slot = [1, 2, 3, 4, 5, 6, 7].find(value => !used.includes(value));
  if (!slot) throw new Error('This board has no free channel.');
  return withChannel(radio, slot, channel.name, channel.id);
}

/** Removes only that channel, found by its ID, or returns nothing when it isn't there. */
export function removeTemporary(radio: RadioConfig, channel: TemporaryChannel) {
  const row = channelList(radio).find(item => item.id === channel.id);
  return row && withChannel(radio, row.slot, '', 0);
}
