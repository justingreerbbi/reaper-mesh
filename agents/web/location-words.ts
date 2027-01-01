// Sharing a location privately (D76): the choices and what they say, and showing where people are.
// The mobile app uses this file too, so both read the same.
import type { SharedPlace } from '../../packages/agent-core/private-location.ts';
import type { Precision } from '../../packages/protocol/private-location.ts';

export const PRECISION_CHOICES: readonly Readonly<{ value: Precision; label: string }>[] = [
  { value: 0, label: 'Exact' },
  { value: 1, label: 'About 100 m' },
  { value: 2, label: 'About 1 km' },
];
/** In minutes. Zero is until the person stops it. */
export const TIME_CHOICES: readonly Readonly<{ value: number; label: string }>[] = [
  { value: 60, label: '1 hour' },
  { value: 480, label: '8 hours' },
  { value: 0, label: 'Until I stop' },
];
export const LOCATION_INTRO =
  'Only the people and private channels you choose can read it. It goes out encrypted, as a message of its own to each one.';
export const LOCATION_OPEN_WARNING =
  'Your radio is also set to announce its position to other radios, without this protection. Starting turns that off.';
export const LOCATION_STILL_OPEN =
  'Your radio is still announcing its position to other radios, without this protection. Turn that off to share only with the people you chose.';
export const LOCATION_LIMITS =
  'Others can still see that a radio is sending, but not what, whose it is or who it is for. Anyone you share with can keep what they receive after you stop, and everyone with a channel’s key can read what is shared there.';
/** Shown where places are kept, while no app PIN is set. */
export const NO_PIN_HINT =
  'Places on your map are saved in this app. Set an app PIN in This app to lock them.';
export const NOBODY_YET =
  'Nobody to share with yet. Create or join a private channel, or write to someone first. Public can’t be used, because anyone can read it.';

export function joinNames(names: readonly string[]) {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
/** How exact a shared place is, for the line under someone's name. */
export const precisionText = (precision: Precision) =>
  ['', 'within about 100 m', 'within about 1 km'][precision];

/** What the map and the list of nodes know about someone. */
export type PlacedNode = {
  node: string;
  name: string;
  heardAt: number;
  position?: Readonly<{ latitude: number; longitude: number }>;
  /** Set when `position` was shared privately with this radio, and not announced openly. */
  shared?: Readonly<{ at: number; precision: Precision; direct: boolean }>;
};
type Shared<T> = T & Pick<PlacedNode, 'shared'>;
/**
 * The nodes heard, with the places shared privately put in. The newer of the two wins, and someone
 * who was never heard openly gets a row of their own.
 */
export function withPlaces<T extends PlacedNode>(
  nodes: readonly T[],
  places: readonly SharedPlace[],
  same: (a: string, b: string) => boolean,
): readonly (Shared<T> | PlacedNode)[] {
  if (!places.length) return nodes;
  const shared = ({ at, precision, direct }: SharedPlace) => ({ at, precision, direct });
  const rows: (Shared<T> | PlacedNode)[] = nodes.map(node => {
    const place = places.find(row => same(row.node, node.node));
    if (!place || (node.position && node.heardAt > place.at)) return node;
    return {
      ...node,
      heardAt: Math.max(node.heardAt, place.at),
      position: place.position,
      shared: shared(place),
    };
  });
  for (const place of places)
    if (!nodes.some(node => same(node.node, place.node)))
      rows.push({
        node: place.node,
        name: '',
        heardAt: place.at,
        position: place.position,
        shared: shared(place),
      });
  return rows.sort((a, b) => b.heardAt - a.heardAt);
}
