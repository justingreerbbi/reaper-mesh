// Private location sharing in the portal (D76): its link to the radio, the keys that protect it, and
// turning off what the radio itself announces. The rules are in agent-core.
import type { ConfigModel } from './model.ts';
import type { LocationTarget } from '../../packages/agent-core/private-location.ts';
import {
  FAST_GAP_MS,
  LONG_RANGE_GAP_MS,
  type LocationLink,
} from '../../packages/agent-core/private-location.ts';
import { isPrivateMessage } from '../../packages/protocol/private-message.ts';
import { current, currentLocations, currentPrivate, nodeCache, recovery } from './app-state.ts';
import { saveConfig } from './config-save.ts';
import { canonicalNode } from './conversations.ts';
import { currentPlace, wantLocation } from './location.ts';
import { withPlaces } from './location-words.ts';
import { followsBrowser, setFollowsBrowser } from './position-feed.ts';
import { isDirect } from './send-rules.ts';
import { NO_POSITION, writableConfig } from './settings-draft.ts';
import { lastDeviceId } from './messages-ui.ts';
import { openReceived } from './outgoing.ts';
import { linkOf, sealForChannel } from './private-ui.ts';

const same = (a: string, b: string) => canonicalNode(a) === canonicalNode(b);
/** Every node heard, with the places people share with this radio privately. */
export const knownNodes = () =>
  withPlaces(nodeCache.nodes, currentLocations().places(lastDeviceId()), same);

/** The text of a message that came encrypted and opened here. */
function read(item: LocationLink['received'][number]): string | undefined {
  if (isDirect(item.destination)) {
    if (!isPrivateMessage(item.payloadHex)) return undefined;
    const opened = currentPrivate().open(item);
    return opened.state === 'decrypted' ? opened.text : undefined;
  }
  const opened = openReceived(item);
  return opened?.state === 'decrypted' ? opened.text : undefined;
}
/** Another member of a channel can't move someone on the map: the place has to be signed by them. */
function genuine(item: LocationLink['received'][number]) {
  if (isDirect(item.destination)) return true;
  const opened = openReceived(item);
  if (opened?.state !== 'decrypted') return false;
  // One from before messages were signed was never taken in twice, so it isn't here any more.
  const by = currentPrivate().signature(item.device, item.origin, opened.signed);
  return by === 'verified' || by === 'known' || by === 'unknown';
}

/** Runs before the messages are drawn, so a position is gone by the time they are read. */
export function tickPrivateLocation() {
  const { adapter } = current();
  const { connection } = adapter;
  const { device } = connection;
  const locations = currentLocations();
  const sharing = locations.sharing(device);
  wantLocation(
    'private-location',
    !!sharing && recovery.writable && connection.sync.state === 'ready',
  );
  if (!device || !recovery.writable) return;
  const place = currentPlace();
  const { config } = connection.sync;
  // The person's own messages go first, unless they wait for a key.
  const writing = currentPrivate()
    .waiting(device)
    .some(row => !row.held && currentPrivate().contact(device, row.to).state !== 'waiting');
  const link = linkOf(adapter);
  locations.tick({
    ...link,
    canSend: link.canSend && !writing,
    fix: place && {
      latitude: place.lngLat[1],
      longitude: place.lngLat[0],
      at: place.at,
      accuracy: place.accuracy,
    },
    gapMs: config?.radio?.preset === 'US915_LONG1' ? LONG_RANGE_GAP_MS : FAST_GAP_MS,
    seal: (text: string, target: LocationTarget) => {
      if (target.kind === 'person') return currentPrivate().sealNow(device, target.node, 0, text);
      // Unsigned, nobody would take it in.
      return currentPrivate().signer(device) ? sealForChannel(target.channel, text) : undefined;
    },
    read,
    genuine,
  });
}

/** Whether the radio announces a position by itself, which this protection doesn't cover. */
export function announcesPosition(model: ConfigModel) {
  const { config } = model.adapter.connection.sync;
  return !!config?.position?.share && config.position.source === 1;
}
/**
 * Stops the radio announcing a position. One that came from following this browser is cleared, and a
 * point the person set stays saved.
 */
export async function stopAnnouncing(model: ConfigModel) {
  const { connection } = model.adapter;
  const { device } = connection;
  const config = writableConfig(connection);
  if (!device || !config.position) return;
  if (connection.writeBlockReason) throw new Error(connection.writeBlockReason);
  const followed = followsBrowser(localStorage, device);
  const position = followed ? NO_POSITION : { ...config.position, share: false };
  if (followed) setFollowsBrowser(localStorage, device, false);
  const outcome = await saveConfig(model, { ...config, position });
  if (outcome !== 'committed')
    throw new Error("Your radio didn't turn off its own announcements. Try again.");
}
