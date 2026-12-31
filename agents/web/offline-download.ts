// Downloads the tiles of saved map areas, a few at a time, and picks up where it left off.
import {
  countTiles,
  isCovered,
  MAX_BYTES,
  PARALLEL,
  sampleTiles,
  SOURCES,
  STREETS_INDEX,
  streetsTemplate,
  tilesOf,
  tileUrl,
  WORDS,
  type Bounds,
  type MapKind,
  type Sample,
  type Tile,
} from './offline-maps.ts';
import type { OfflineStore, SavedArea, WebMap } from './offline-store.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const TRIES = 3;
const REQUEST_MS = 30_000;

/** A failure that has words for the person. */
class Problem extends Error {
  lost: boolean;
  final: boolean;
  constructor(message: string, { lost = false, final = false } = {}) {
    super(message);
    this.lost = lost;
    this.final = final;
  }
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

/** Fetches one tile. An empty result means the map has nothing there. */
async function fetchTile(
  fetcher: Fetch,
  url: string,
  signal: AbortSignal,
  retryMs: number,
): Promise<ArrayBuffer> {
  for (let attempt = 1; ; attempt++) {
    let problem: Problem;
    try {
      const response = await fetcher(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
      });
      if (response.status === 404 || response.status === 204) return new ArrayBuffer(0);
      if (response.ok) return await response.arrayBuffer();
      problem = new Problem(WORDS.server);
    } catch {
      problem = new Problem(WORDS.lost, { lost: true });
    }
    signal.throwIfAborted();
    if (attempt === TRIES) throw problem;
    await wait(retryMs * attempt, signal);
    signal.throwIfAborted();
  }
}

export async function currentTemplate(
  kind: MapKind,
  fetcher: Fetch,
  signal?: AbortSignal,
): Promise<string> {
  const { template } = SOURCES[kind];
  if (template) return template;
  const response = await fetcher(STREETS_INDEX, { signal });
  if (!response.ok) throw new Error(WORDS.server);
  return streetsTemplate(await response.json());
}

/** Fetches a few real tiles of an area, to tell its size and whether the map covers it. */
export async function sampleArea(
  kind: MapKind,
  bounds: Bounds,
  maxZoom: number,
  fetcher: Fetch,
  signal: AbortSignal,
): Promise<{ samples: Sample[]; covered: boolean }> {
  const template = await currentTemplate(kind, fetcher, signal);
  const tiles = sampleTiles(bounds, maxZoom);
  const samples: Sample[] = [];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let tile = tiles.shift(); tile; tile = tiles.shift()) {
        const data = await fetchTile(fetcher, tileUrl(template, tile), signal, 500);
        samples.push({ tile, bytes: data.byteLength });
      }
    }),
  );
  return { samples, covered: isCovered(kind, samples) };
}

export class OfflineDownloads {
  areas: SavedArea[] = [];
  /** Set when the browser refuses to open its storage. */
  problem = '';
  #store: OfflineStore;
  #fetch: Fetch;
  #changed: () => void;
  #retryMs: number;
  #running: { map: WebMap; stop: AbortController; ended: Promise<void> } | undefined;
  #stopped = false;

  constructor(
    store: OfflineStore,
    options: { fetch?: Fetch; changed?: () => void; retryMs?: number } = {},
  ) {
    this.#store = store;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#changed = options.changed ?? (() => {});
    this.#retryMs = options.retryMs ?? 1000;
  }

  async load() {
    try {
      this.areas = await this.#store.areas();
    } catch {
      this.problem = 'This browser does not let the app save maps.';
    }
    this.#changed();
  }
  get maps(): WebMap[] {
    return this.areas.flatMap(area => area.maps);
  }

  async add(input: { name: string; bounds: Bounds; maps: { kind: MapKind; maxZoom: number }[] }) {
    // The address is looked up now and kept, so a new release can't change it half way.
    const templates = await Promise.all(
      input.maps.map(({ kind }) => currentTemplate(kind, this.#fetch)),
    );
    const area: SavedArea = {
      id: crypto.randomUUID(),
      name: input.name,
      bounds: input.bounds,
      createdAt: Date.now(),
      maps: input.maps.map(({ kind, maxZoom }, index) => ({
        id: crypto.randomUUID(),
        kind,
        maxZoom,
        bounds: input.bounds,
        template: templates[index],
        tiles: countTiles(input.bounds, maxZoom),
        done: 0,
        bytes: 0,
        state: 'active',
      })),
    };
    await this.#store.putArea(area);
    this.areas = [area, ...this.areas];
    this.#changed();
    void this.run();
    return area;
  }
  async rename(area: SavedArea, name: string) {
    area.name = name.trim().slice(0, 48) || area.name;
    await this.#store.putArea(area);
    this.#changed();
  }
  async remove(area: SavedArea) {
    const map = this.#running?.map;
    if (map && area.maps.includes(map)) await this.#halt();
    await this.#store.deleteArea(area);
    this.areas = this.areas.filter(row => row !== area);
    this.#changed();
    void this.run();
  }
  async pause(area: SavedArea) {
    for (const map of area.maps) if (map.state === 'active') map.state = 'paused';
    const map = this.#running?.map;
    if (map && area.maps.includes(map)) await this.#halt();
    await this.#store.putArea(area);
    this.#changed();
    void this.run();
  }
  /** Carries on after a pause or a failure. */
  async resume(area: SavedArea) {
    for (const map of area.maps)
      if (map.state === 'paused' || (map.state === 'failed' && !map.final)) this.#activate(map);
    await this.#store.putArea(area);
    this.#changed();
    void this.run();
  }
  /** Carries on with what a lost connection stopped. */
  async resumeLost() {
    for (const area of this.areas)
      if (area.maps.some(map => map.state === 'failed' && map.lost)) await this.resume(area);
  }
  #activate(map: WebMap) {
    map.state = 'active';
    delete map.problem;
    delete map.lost;
  }
  async #halt() {
    const running = this.#running;
    running?.stop.abort();
    await running?.ended;
  }
  /** Stops for good, keeping what's saved. */
  async stop() {
    this.#stopped = true;
    await this.#halt();
    this.#store.close();
  }

  /** Works through the waiting maps, one at a time. Safe to call when it's already running. */
  async run() {
    while (!this.#running && !this.#stopped) {
      // Oldest first, in the order they were asked for.
      const area = this.areas.findLast(row => row.maps.some(map => map.state === 'active'));
      const map = area?.maps.find(row => row.state === 'active');
      if (!area || !map) return;
      const stop = new AbortController();
      const ended = this.#download(area, map, stop);
      this.#running = { map, stop, ended };
      await ended;
      this.#running = undefined;
      this.#changed();
    }
  }

  async #download(area: SavedArea, map: WebMap, stop: AbortController) {
    try {
      const have = await this.#store.saved(map.id);
      map.done = have.size;
      // Counted as tiles arrive, so tiles still being saved can't take it over the limit.
      let received = map.bytes;
      const tiles = tilesOf(map.bounds, map.maxZoom);
      const worker = async () => {
        for (const tile of tiles) {
          if (have.has(tile.join('/'))) continue;
          stop.signal.throwIfAborted();
          const data = await fetchTile(
            this.#fetch,
            tileUrl(map.template, tile),
            stop.signal,
            this.#retryMs,
          );
          received += data.byteLength;
          if (received > MAX_BYTES) throw new Problem(WORDS.tooBig, { final: true });
          await this.#store.putTile(area, map, tile, data);
          this.#changed();
        }
      };
      let failure: unknown;
      // One failure stops the others, and all of them have ended before this does.
      await Promise.all(
        Array.from({ length: PARALLEL }, () =>
          worker().catch(error => {
            if (!stop.signal.aborted) failure = error;
            stop.abort();
          }),
        ),
      );
      if (failure) throw failure;
      if (stop.signal.aborted) return;
      map.state = 'done';
      await this.#store.putArea(area);
    } catch (error) {
      map.state = 'failed';
      const full = error instanceof DOMException && error.name === 'QuotaExceededError';
      map.problem = full
        ? 'This browser has no room for more. Delete a saved area or free some space, then retry.'
        : error instanceof Problem
          ? error.message
          : 'This browser could not save the map. Retry, or reload the page.';
      map.lost = error instanceof Problem && error.lost;
      map.final = error instanceof Problem && error.final;
      await this.#store.putArea(area).catch(() => {});
    }
  }
}
