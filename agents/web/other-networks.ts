/**
 * Public on Meshtastic and MeshCore (D75): what a board's switch does, what it costs, and how a
 * message from there reads here. The mobile app uses this file too.
 */
import type { Connection } from '../../packages/agent-core/connection.ts';

export const OTHER_NETWORKS_WARNING =
  'Your radio will take turns listening to other networks. You may miss messages, including private messages and channels, and your range may be shorter. Messages you send on Public can be read by strangers, along with this device’s name, and may be copied to the internet.';
export const OTHER_NETWORKS_REMINDER =
  'Public also reaches Meshtastic and MeshCore. Strangers can read it, and you may miss messages.';

/** The most a MeshCore message holds, sender's name included. */
const MESHCORE_TEXT_BYTES = 160;
const NAME_BYTES = 32;

export type OtherNetwork = 'Meshtastic' | 'MeshCore';
/** The network a message came from, by the sender ID its board gave it. */
export function otherNetwork(origin: string): OtherNetwork | undefined {
  return /^meshtastic-[0-9a-f]{8}$/.test(origin)
    ? 'Meshtastic'
    : /^meshcore-[0-9a-f]{8}$/.test(origin)
      ? 'MeshCore'
      : undefined;
}
/**
 * The sender and the words of a message from another network. The board puts the name first, and
 * nobody has checked it: anyone there can use any name.
 */
export function otherMessage(origin: string, text: string) {
  const network = otherNetwork(origin);
  if (!network) return undefined;
  const split = text.indexOf(': ');
  return split > 0
    ? { network, name: text.slice(0, split), text: text.slice(split + 2) }
    : { network, name: 'Unknown', text };
}

/** Whether this board is using the other networks now, which the switch alone doesn't decide. */
export function usesOtherNetworks(connection: Connection) {
  const { config } = connection.sync;
  return (
    !!config?.otherNetworks && !config.repeater && !otherNetworksIdle(connection, config.radio)
  );
}
/** Why the switch does nothing with these radio settings, or undefined when it works. */
export function otherNetworksIdle(
  connection: Connection,
  radio: Readonly<{ mode: string; preset: string }> | undefined,
): string | undefined {
  if (!radio || radio.mode === 'off') return 'Turn the radio on to use this.';
  if (radio.preset !== 'US915_LONG1') return 'This needs Range set to Long range.';
  if (connection.network?.networkMode === 2)
    return "This does nothing on a team's network, where Public stays inside the team.";
  return undefined;
}

/** The longest Public message that arrives whole on every network, sent under this device's name. */
export function otherNetworksLimit(label: string) {
  const name = Math.min(new TextEncoder().encode(label || 'Reaper Mesh').length, NAME_BYTES);
  return MESHCORE_TEXT_BYTES - name - 2;
}
