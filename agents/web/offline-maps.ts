// Which maps can be saved for offline use, how much an area holds, and how a saved area is drawn.
// The mobile app uses this file too (scripts/port-protocol.mjs there), so both apps count, limit and
// say the same things. It has to stay free of the DOM and of any map library.

/** [west, south, east, north] in degrees. West is greater than east across the 180th meridian. */
export type Bounds = readonly [number, number, number, number];
export type MapKind = 'streets' | 'topo' | 'imagery';
export type Detail = 'low' | 'medium' | 'high';
export type Tile = readonly [z: number, x: number, y: number];

/**
 * OpenFreeMap's terms for one download: 3,000 tiles, 50 MB and 4 requests at once
 * (https://openfreemap.org/tos/, December 19, 2026). The US Geological Survey publishes no limit,
 * so its maps get the same ones. Bytes are counted after unpacking, which is never fewer than sent.
 */
export const MAX_TILES = 3000;
export const MAX_BYTES = 50_000_000;
export const PARALLEL = 4;

export const DETAILS: readonly { id: Detail; label: string }[] = [
  { id: 'low', label: 'Low detail' },
  { id: 'medium', label: 'Medium detail' },
  { id: 'high', label: 'High detail' },
];

const usgs = (name: string) =>
  `https://basemap.nationalmap.gov/arcgis/rest/services/${name}/MapServer/tile/{z}/{y}/{x}`;
const USGS_CREDIT = 'U.S. Geological Survey, National Geospatial Program';

/** Streets name their current tile address here. It changes with each release of the map. */
export const STREETS_INDEX = 'https://tiles.openfreemap.org/planet';

type Source = {
  label: string;
  /** The deepest zoom saved at each detail. */
  zoom: Record<Detail, number>;
  /** Typical bytes of a tile well above the deepest zoom. */
  typical: number;
  /** Undefined for Streets, which look theirs up. */
  template?: string;
  credit: string;
};
export const SOURCES: Record<MapKind, Source> = {
  streets: {
    label: 'Streets',
    zoom: { low: 10, medium: 12, high: 14 },
    typical: 180_000,
    credit: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap',
  },
  topo: {
    label: 'Topo',
    zoom: { low: 12, medium: 14, high: 16 },
    typical: 32_000,
    template: usgs('USGSTopo'),
    credit: USGS_CREDIT,
  },
  imagery: {
    label: 'Satellite',
    zoom: { low: 12, medium: 14, high: 16 },
    typical: 25_000,
    template: usgs('USGSImageryOnly'),
    credit: USGS_CREDIT,
  },
};
export const KINDS = Object.keys(SOURCES) as MapKind[];

/** Only an address on the expected server is ever saved or asked for. */
export function streetsTemplate(index: unknown): string {
  const template = (index as { tiles?: unknown[] } | null)?.tiles?.[0];
  if (
    typeof template !== 'string' ||
    !/^https:\/\/tiles\.openfreemap\.org\/[\w/-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(template)
  )
    throw new Error('The street map service gave an answer this app does not understand.');
  return template;
}
export const tileUrl = (template: string, [z, x, y]: Tile) =>
  template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));

/** Web Mercator stops here. */
const MAX_LATITUDE = 85.0511;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/** The part of a view that a map can hold, whichever copy of the world it was over. */
export function normalizeBounds([west, south, east, north]: Bounds): Bounds {
  const [s, n] = [south, north].map(lat => clamp(lat, -MAX_LATITUDE, MAX_LATITUDE));
  if (east - west >= 360) return [-180, s, 180, n];
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  // 180 stays 180, so an area that ends there isn't mistaken for one that crosses it.
  return [round(wrap(west)), round(s), round(east === 180 ? 180 : wrap(east)), round(n)];
}

const columnOf = (lng: number, z: number) =>
  clamp(Math.floor(((lng + 180) / 360) * 2 ** z), 0, 2 ** z - 1);
function rowOf(lat: number, z: number) {
  const angle = (clamp(lat, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI) / 180;
  const y = (1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2;
  return clamp(Math.floor(y * 2 ** z), 0, 2 ** z - 1);
}
/** The tiles of one zoom level: rows, and one or two runs of columns. */
function cover([west, south, east, north]: Bounds, z: number) {
  const [from, to] = [columnOf(west, z), columnOf(east, z)];
  const last = 2 ** z - 1;
  const columns =
    west <= east
      ? [[from, to]]
      : from <= to
        ? [[0, last]]
        : [
            [from, last],
            [0, to],
          ];
  return { columns, top: rowOf(north, z), bottom: rowOf(south, z) };
}
export function countAt(bounds: Bounds, z: number) {
  const { columns, top, bottom } = cover(bounds, z);
  return columns.reduce((sum, [from, to]) => sum + to - from + 1, 0) * (bottom - top + 1);
}
/** Every level from the whole world down, so zooming out offline never leaves the map blank. */
export function countTiles(bounds: Bounds, maxZoom: number) {
  let total = 0;
  for (let z = 0; z <= maxZoom; z++) total += countAt(bounds, z);
  return total;
}
/** Widest view first, so a download that stops early is still useful. */
export function* tilesOf(bounds: Bounds, maxZoom: number): Generator<Tile> {
  for (let z = 0; z <= maxZoom; z++) {
    const { columns, top, bottom } = cover(bounds, z);
    for (const [from, to] of columns)
      for (let y = top; y <= bottom; y++) for (let x = from; x <= to; x++) yield [z, x, y];
  }
}

const spanOf = ([west, , east]: Bounds) => (west <= east ? east - west : east - west + 360);
export function contains(bounds: Bounds, [lng, lat]: readonly [number, number]) {
  const [west, south, , north] = bounds;
  const offset = (((lng - west) % 360) + 360) % 360;
  return lat >= south && lat <= north && offset <= spanOf(bounds);
}
export function intersects(a: Bounds, b: Bounds) {
  if (a[1] > b[3] || b[1] > a[3]) return false;
  return contains([a[0], -90, a[2], 90], [b[0], 0]) || contains([b[0], -90, b[2], 90], [a[0], 0]);
}
export const centerOf = (bounds: Bounds): [number, number] => [
  wrap(bounds[0] + spanOf(bounds) / 2),
  (bounds[1] + bounds[3]) / 2,
];
/** A closed outline, continuous across the 180th meridian. */
export function outlineOf(bounds: Bounds): [number, number][] {
  const [west, south, , north] = bounds;
  const east = west + spanOf(bounds);
  return [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
    [west, north],
  ];
}

/** A few real tiles spread over the area, whose sizes stand in for the rest. */
export function sampleTiles(bounds: Bounds, maxZoom: number): Tile[] {
  const [west, south, , north] = bounds;
  const at = (z: number, across: number, down: number): Tile => [
    z,
    columnOf(wrap(west + spanOf(bounds) * across), z),
    rowOf(north - (north - south) * down, z),
  ];
  const tiles = [
    at(maxZoom, 0.5, 0.5),
    at(maxZoom, 0.2, 0.2),
    at(maxZoom, 0.8, 0.2),
    at(maxZoom, 0.2, 0.8),
    at(maxZoom, 0.8, 0.8),
    at(maxZoom - 1, 0.3, 0.5),
    at(maxZoom - 1, 0.7, 0.5),
    at(maxZoom - 2, 0.5, 0.5),
  ];
  return [...new Map(tiles.map(tile => [tile.join('/'), tile])).values()];
}
/** Sizes of the US Geological Survey's empty tiles: plain white, black or water. */
const EMPTY_TILES = [872, 2419, 2421];
export type Sample = { tile: Tile; bytes: number };
/** Streets cover the world. The others answer with nothing, or an empty tile, outside the US. */
export const isCovered = (kind: MapKind, samples: readonly Sample[]) =>
  kind === 'streets' || samples.some(({ bytes }) => bytes > 0 && !EMPTY_TILES.includes(bytes));

export function estimateBytes(
  kind: MapKind,
  bounds: Bounds,
  maxZoom: number,
  samples: readonly Sample[],
) {
  const { typical } = SOURCES[kind];
  const average = (z: number) => {
    const sizes = samples.filter(({ tile }) => tile[0] === z).map(({ bytes }) => bytes);
    return sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : typical;
  };
  let total = 0;
  for (let z = 0; z <= maxZoom; z++) total += countAt(bounds, z) * average(z);
  return Math.round(total);
}

export type Plan = {
  kind: MapKind;
  maxZoom: number;
  tiles: number;
  /** Undefined until the samples are in. */
  bytes?: number;
  covered?: boolean;
};
export const formatCount = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
export function formatBytes(bytes: number) {
  if (bytes < 950_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  const mb = bytes / 1_000_000;
  return `${mb < 9.95 ? mb.toFixed(1) : formatCount(Math.round(mb))} MB`;
}

const join = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** Why a download can't start, in words for the person, or undefined when it can. */
export function planProblem(plans: readonly Plan[]): string | undefined {
  if (!plans.length) return 'Choose at least one map.';
  const outside = plans.filter(plan => plan.covered === false);
  if (outside.length)
    return `${join(outside.map(plan => SOURCES[plan.kind].label))} can't be downloaded here. ${
      outside.length > 1 ? 'They only cover' : 'It only covers'
    } the United States. Only Streets can be downloaded in this area.`;
  for (const { kind, tiles, bytes } of plans) {
    const { label } = SOURCES[kind];
    if (tiles > MAX_TILES)
      return `This area is too big: ${label} needs ${formatCount(tiles)} tiles, and the limit is ${formatCount(MAX_TILES)}. Zoom in or choose less detail.`;
    if (bytes !== undefined && bytes > MAX_BYTES)
      return `This area is too big: ${label} needs about ${formatBytes(bytes)}, and the limit is ${formatBytes(MAX_BYTES)}. Zoom in or choose less detail.`;
  }
  return undefined;
}
/** The most detail that fits, for a choice the person hasn't made themselves. */
export function bestDetail(kinds: readonly MapKind[], bounds: Bounds): Detail {
  const fits = (detail: Detail) =>
    kinds.every(kind => countTiles(bounds, SOURCES[kind].zoom[detail]) <= MAX_TILES);
  return fits('high') ? 'high' : fits('medium') ? 'medium' : 'low';
}

export const WORDS = {
  action: 'Download this area',
  about: 'Saves the part of the map you can see. Move or zoom the map to change it.',
  list: 'Saved areas',
  none: 'No saved areas yet. Areas you download show here, and the map uses them when there is no internet.',
  offline: "There's no internet. Connect to download a map.",
  lost: 'The internet connection was lost. It carries on when you are back online, or select Retry.',
  tooBig:
    'This turned out bigger than the 50 MB limit, so it stopped. Delete it, then choose less detail or a smaller area.',
  server: 'The map service is not answering. Try again later.',
} as const;

/** What a saved map is worth knowing by, wherever the app keeps it. */
export type SavedMap = {
  id: string;
  kind: MapKind;
  bounds: Bounds;
  maxZoom: number;
  /** The exact address its tiles came from. A newer release of Streets uses another. */
  template: string;
  /** Tiles saved so far. */
  done: number;
};
export type MapState = 'active' | 'paused' | 'done' | 'failed';
type AreaProgress = {
  name: string;
  createdAt: number;
  maps: readonly { tiles: number; done: number; bytes: number; state: MapState }[];
};
/** An area's state is that of the map in it that most needs attention. */
export const areaState = ({ maps }: AreaProgress): MapState =>
  (['failed', 'active', 'paused'] as const).find(s => maps.some(m => m.state === s)) ?? 'done';
export const areaTotal = ({ maps }: AreaProgress, key: 'done' | 'tiles' | 'bytes') =>
  maps.reduce((sum, map) => sum + map[key], 0);
export function areaProgress(area: AreaProgress) {
  const size = formatBytes(areaTotal(area, 'bytes'));
  const state = areaState(area);
  if (state === 'done') return `${size} · saved ${new Date(area.createdAt).toLocaleDateString()}`;
  const word = { active: 'Downloading', paused: 'Paused', failed: 'Stopped' }[state];
  return `${word} · ${formatCount(areaTotal(area, 'done'))} of ${formatCount(areaTotal(area, 'tiles'))} tiles · ${size}`;
}
/** The first number that isn't taken. */
export function nextAreaName(areas: readonly { name: string }[]) {
  const taken = new Set(areas.map(area => area.name));
  let n = areas.length + 1;
  while (taken.has(`Area ${n}`)) n++;
  return `Area ${n}`;
}

/** The choice in Map layers, and the saved maps that stand in for it, best first. */
const STAND_INS: Record<string, readonly MapKind[]> = {
  dark: ['streets', 'topo', 'imagery'],
  topo: ['topo', 'streets', 'imagery'],
  imagery: ['imagery', 'topo', 'streets'],
};
/** The saved maps to draw over a view, all of one kind. Empty when none of them reaches it. */
export function savedToShow<T extends SavedMap>(
  saved: readonly T[],
  basemap: string,
  view: Bounds,
): T[] {
  const near = saved.filter(map => map.done > 0 && intersects(map.bounds, view));
  const order = STAND_INS[basemap] ?? STAND_INS.dark;
  const middle = centerOf(view);
  const kind =
    order.find(k => near.some(map => map.kind === k && contains(map.bounds, middle))) ??
    order.find(k => near.some(map => map.kind === k));
  // Less detail first, so more detail is drawn over it.
  return near.filter(map => map.kind === kind).sort((a, b) => a.maxZoom - b.maxZoom);
}
/** Says what the map is showing while there's no internet. */
export function offlineWords(shown: MapKind | undefined, basemap: string, anySaved: boolean) {
  if (!shown)
    return anySaved
      ? 'No internet, and no saved map here. Dashed boxes show what you have saved.'
      : 'No internet, and no saved maps. Places and distances still work.';
  const { label } = SOURCES[shown];
  const wanted = (STAND_INS[basemap] ?? STAND_INS.dark)[0];
  return wanted === shown
    ? `No internet. Showing your saved ${label} map.`
    : `No internet, and ${SOURCES[wanted].label} isn't saved here. Showing your saved ${label} map.`;
}

type Paint = Record<string, unknown>;
const RAMP = (...stops: number[]) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
/** Bundled with the phone app. A browser draws it with its own font. */
const FONT = ['NotoSans'];
const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];

/** Reaper Mesh's own street style for OpenMapTiles data. It has no icons, so it needs no sprite. */
function streetLayers(source: string, light: boolean, imperial: boolean) {
  const c = light
    ? {
        land: '#ecebe6',
        green: '#d5e0c8',
        built: '#dedcd4',
        water: '#a9c7dc',
        minor: '#ffffff',
        major: '#f3d9a0',
        trunk: '#e8b96a',
        edge: '#b9b5a8',
        rail: '#a09c92',
        path: '#9a8f74',
        border: '#8d8a83',
        text: '#22231f',
        halo: '#f6f5f1',
        wet: '#2f5f80',
      }
    : {
        land: '#151713',
        green: '#1c2619',
        built: '#22251f',
        water: '#16303f',
        minor: '#3b3f37',
        major: '#5d6156',
        trunk: '#8a8256',
        edge: '#0b0c0a',
        rail: '#4a4a44',
        path: '#5a5744',
        border: '#7d8175',
        text: '#d9dcd2',
        halo: '#0b0c0a',
        wet: '#7fb0cc',
      };
  const MAJOR = ['motorway', 'trunk', 'primary'];
  const MIDDLE = ['secondary', 'tertiary'];
  const of = (key: string, values: string[]) => ['match', ['get', key], values, true, false];
  const layer = (id: string, type: string, from: string, paint: Paint, more: Paint = {}) => ({
    id: `${source}-${id}`,
    type,
    source,
    'source-layer': from,
    paint,
    ...more,
  });
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const road = (id: string, classes: string[], color: string, width: unknown, minzoom: number) =>
    layer(
      id,
      'line',
      'transportation',
      { 'line-color': color, 'line-width': width },
      { filter: of('class', classes), layout: round, minzoom },
    );
  const label = (id: string, from: string, size: unknown, more: Paint, color = c.text) =>
    layer(
      id,
      'symbol',
      from,
      { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4 },
      {
        ...more,
        layout: {
          'text-field': NAME,
          'text-font': FONT,
          'text-size': size,
          'text-max-width': 8,
          ...(more.layout as Paint | undefined),
        },
      },
    );
  return [
    layer(
      'land',
      'fill',
      'landcover',
      { 'fill-color': c.green },
      {
        filter: of('class', ['wood', 'grass', 'wetland', 'farmland']),
      },
    ),
    layer('park', 'fill', 'park', { 'fill-color': c.green }),
    layer(
      'built',
      'fill',
      'landuse',
      { 'fill-color': c.built },
      {
        filter: of('class', [
          'residential',
          'commercial',
          'industrial',
          'retail',
          'military',
          'school',
          'hospital',
        ]),
      },
    ),
    layer('water', 'fill', 'water', { 'fill-color': c.water }),
    layer('river', 'line', 'waterway', {
      'line-color': c.water,
      'line-width': RAMP(8, 0.6, 14, 2, 18, 6),
    }),
    layer(
      'building',
      'fill',
      'building',
      {
        'fill-color': c.built,
        'fill-outline-color': c.edge,
      },
      { minzoom: 14 },
    ),
    layer(
      'path',
      'line',
      'transportation',
      {
        'line-color': c.path,
        'line-width': RAMP(12, 0.7, 18, 3),
        'line-dasharray': [2, 1.5],
      },
      { filter: of('class', ['path', 'track']), minzoom: 12 },
    ),
    layer(
      'rail',
      'line',
      'transportation',
      {
        'line-color': c.rail,
        'line-width': RAMP(10, 0.6, 18, 3),
      },
      { filter: of('class', ['rail', 'transit']), minzoom: 10 },
    ),
    road('edge', [...MAJOR, ...MIDDLE], c.edge, RAMP(6, 1.2, 12, 4, 18, 26), 8),
    road('minor', ['minor', 'service'], c.minor, RAMP(11, 0.5, 14, 2, 18, 14), 11),
    road('middle', MIDDLE, c.major, RAMP(8, 0.6, 12, 2, 18, 20), 8),
    road('major', MAJOR, c.trunk, RAMP(4, 0.5, 8, 1.2, 12, 3, 18, 22), 4),
    layer(
      'border',
      'line',
      'boundary',
      {
        'line-color': c.border,
        'line-width': RAMP(2, 0.6, 10, 1.6),
        'line-dasharray': [4, 2],
      },
      { filter: ['<=', ['get', 'admin_level'], 4] },
    ),
    label('road-name', 'transportation_name', RAMP(12, 11, 18, 15), {
      minzoom: 12,
      layout: { 'symbol-placement': 'line' },
    }),
    label('water-name', 'water_name', 12, {}, c.wet),
    label('peak', 'mountain_peak', 11, {
      minzoom: 11,
      layout: {
        'text-field': [
          'concat',
          NAME,
          '\n',
          ['to-string', ['get', imperial ? 'ele_ft' : 'ele']],
          imperial ? ' ft' : ' m',
        ],
      },
    }),
    label('poi', 'poi', 11, { minzoom: 15, filter: ['<=', ['get', 'rank'], 15] }),
    label('town', 'place', RAMP(8, 11, 14, 16), {
      filter: of('class', ['town', 'village', 'suburb', 'hamlet', 'neighbourhood', 'quarter']),
      minzoom: 8,
      layout: { 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] },
    }),
    label('city', 'place', RAMP(3, 11, 12, 22), {
      filter: of('class', ['city']),
      minzoom: 4,
      layout: { 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] },
    }),
    label('region', 'place', RAMP(3, 10, 8, 16), {
      filter: of('class', ['state', 'province', 'country']),
      maxzoom: 8,
    }),
  ];
}

/** One source for a saved map. `address` turns its stored address into the one to ask for. */
export function savedSource(map: SavedMap, address: (map: SavedMap) => string) {
  const [west, south, , north] = map.bounds;
  return {
    type: map.kind === 'streets' ? 'vector' : 'raster',
    tiles: [address(map)],
    ...(map.kind === 'streets' ? {} : { tileSize: 256 }),
    minzoom: 0,
    maxzoom: map.maxZoom,
    // A source's bounds can't cross the 180th meridian. Without them it just asks for more tiles.
    ...(map.bounds[0] <= map.bounds[2] ? { bounds: [west, south, map.bounds[2], north] } : {}),
    attribution: SOURCES[map.kind].credit,
  };
}
/** A MapLibre style that draws saved maps, all of one kind. */
export function savedStyle(
  maps: readonly SavedMap[],
  light: boolean,
  options: { address?: (map: SavedMap) => string; glyphs?: string; imperial?: boolean } = {},
) {
  const { address = map => map.template, glyphs, imperial = false } = options;
  const id = (map: SavedMap) => `saved-${map.id}`;
  const pale = maps.length ? savedIsLight(maps[0].kind, light) : light;
  return {
    version: 8 as const,
    ...(glyphs ? { glyphs } : {}),
    sources: Object.fromEntries(maps.map(map => [id(map), savedSource(map, address)])),
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': pale ? '#ecebe6' : '#0b0c0a' },
      },
      ...maps.flatMap(map =>
        map.kind === 'streets'
          ? streetLayers(id(map), light, imperial)
          : [{ id: id(map), type: 'raster', source: id(map) }],
      ),
    ],
  };
}
/** Whether what's drawn straight on a saved map has to be dark. */
export const savedIsLight = (kind: MapKind, day: boolean) =>
  kind === 'topo' || (kind === 'streets' && day);
