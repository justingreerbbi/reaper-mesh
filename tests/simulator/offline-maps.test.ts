// Saved map areas: which tiles an area needs, the limits, and downloads that stop and carry on.
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bestDetail,
  contains,
  countAt,
  countTiles,
  estimateBytes,
  formatBytes,
  intersects,
  isCovered,
  MAX_BYTES,
  MAX_TILES,
  normalizeBounds,
  offlineWords,
  outlineOf,
  PARALLEL,
  planProblem,
  sampleTiles,
  savedStyle,
  savedToShow,
  SOURCES,
  streetsTemplate,
  tilesOf,
  tileUrl,
  type Bounds,
  type SavedMap,
} from '../../agents/web/offline-maps.ts';
import { OfflineStore } from '../../agents/web/offline-store.ts';
import { OfflineDownloads, sampleArea } from '../../agents/web/offline-download.ts';
import { deleteAppDatabases, eraseLocalData } from '../../agents/web/local-data.ts';

const DENVER: Bounds = [-105.01, 39.73, -104.98, 39.75];
const FIJI: Bounds = [179.9, -17, -179.9, -16.8];
const TEMPLATE = 'https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf';

test('an area counts exactly the tiles it lists, each once, from the whole world down', () => {
  for (const bounds of [DENVER, FIJI, [-180, -85, 180, 85] as const])
    for (const zoom of [0, 1, 5]) {
      const tiles = [...tilesOf(bounds, zoom)].map(tile => tile.join('/'));
      assert.equal(tiles.length, countTiles(bounds, zoom));
      assert.equal(new Set(tiles).size, tiles.length);
      assert.equal(tiles[0], '0/0/0');
    }
  assert.equal(countTiles([-180, -85.0511, 180, 85.0511], 3), 1 + 4 + 16 + 64);
  // Known tile: Denver's centre at zoom 14.
  assert.ok([...tilesOf(DENVER, 14)].some(tile => tile.join('/') === '14/3413/6218'));
});

test('an area across the 180th meridian is small, not the rest of the world', () => {
  assert.ok(countAt(FIJI, 10) < 10);
  assert.deepEqual(normalizeBounds([179.9, -17, 180.1, -16.8]), [179.9, -17, -179.9, -16.8]);
  assert.equal(contains(FIJI, [180, -16.9]), true);
  assert.equal(contains(FIJI, [0, -16.9]), false);
  assert.equal(intersects(FIJI, [-179.95, -17, -179, -16]), true);
  assert.equal(intersects(FIJI, DENVER), false);
  assert.equal(outlineOf(FIJI)[1][0] > 180, true);
});

test('a view over another copy of the world, or wider than it, is brought back', () => {
  assert.deepEqual(normalizeBounds([255, 10, 256, 11]), [-105, 10, -104, 11]);
  assert.deepEqual(normalizeBounds([-400, -90, 200, 90]), [-180, -85.0511, 180, 85.0511]);
  assert.deepEqual(normalizeBounds([170, 0, 180, 1]), [170, 0, 180, 1]);
});

test('an area over either limit is refused in words, and exactly at the limit is not', () => {
  const plan = { kind: 'streets', maxZoom: 14, tiles: MAX_TILES, bytes: MAX_BYTES } as const;
  assert.equal(planProblem([plan]), undefined);
  assert.match(planProblem([{ ...plan, tiles: MAX_TILES + 1 }])!, /3,001 tiles.*limit is 3,000/);
  assert.match(planProblem([{ ...plan, bytes: MAX_BYTES + 1 }])!, /limit is 50 MB/);
  assert.match(
    planProblem([plan, { ...plan, kind: 'topo', covered: false }])!,
    /Topo.*United States/,
  );
  assert.match(planProblem([])!, /at least one/);
});

test('the detail offered first is the most that fits', () => {
  assert.equal(bestDetail(['streets', 'topo'], DENVER), 'high');
  const state: Bounds = [-109, 37, -102, 41];
  assert.notEqual(bestDetail(['topo'], state), 'high');
  assert.equal(bestDetail(['topo'], [-125, 25, -66, 49]), 'low');
});

test('the estimate follows the samples, and empty US tiles mean no coverage', () => {
  const tiles = sampleTiles(DENVER, 14);
  assert.ok(tiles.length <= 8 && tiles.every(([z]) => z >= 12));
  const of = (bytes: number) => tiles.map(tile => ({ tile, bytes }));
  const [small, large] = [0, 800_000].map(b => estimateBytes('streets', DENVER, 14, of(b)));
  assert.ok(
    large - small === [12, 13, 14].reduce((sum, z) => sum + countAt(DENVER, z), 0) * 800_000,
  );
  assert.equal(isCovered('topo', of(0)), false);
  assert.equal(isCovered('imagery', of(872)), false);
  assert.equal(isCovered('imagery', of(24_000)), true);
  assert.equal(isCovered('streets', of(0)), true);
  assert.equal(formatBytes(12_345_678), '12 MB');
  assert.equal(formatBytes(1_234_567), '1.2 MB');
});

test('only a tile address on the expected server is accepted', () => {
  assert.equal(streetsTemplate({ tiles: [TEMPLATE] }), TEMPLATE);
  assert.equal(tileUrl(TEMPLATE, [14, 1, 2]).endsWith('_pt/14/1/2.pbf'), true);
  assert.equal(tileUrl(SOURCES.topo.template!, [14, 1, 2]).endsWith('/14/2/1'), true);
  for (const bad of [null, {}, { tiles: ['https://elsewhere.example/{z}/{x}/{y}.pbf'] }])
    assert.throws(() => streetsTemplate(bad));
});

const saved = (over: Partial<SavedMap>): SavedMap => ({
  id: 'a',
  kind: 'streets',
  bounds: DENVER,
  maxZoom: 14,
  template: TEMPLATE,
  done: 5,
  ...over,
});
test('offline, the map uses what is saved here, closest to the chosen layer', () => {
  const streets = saved({});
  const topo = saved({ id: 'b', kind: 'topo' });
  const far = saved({ id: 'c', kind: 'imagery', bounds: FIJI });
  const show = (basemap: string, view = DENVER) =>
    savedToShow([streets, topo, far], basemap, view).map(map => map.id);
  assert.deepEqual(show('dark'), ['a']);
  assert.deepEqual(show('topo'), ['b']);
  assert.deepEqual(show('imagery'), ['b']);
  assert.deepEqual(show('dark', FIJI), ['c']);
  assert.deepEqual(show('dark', [0, 0, 1, 1]), []);
  assert.deepEqual(savedToShow([saved({ done: 0 })], 'dark', DENVER), []);
  assert.match(offlineWords('topo', 'imagery', true), /Satellite isn't saved here.*Topo/);
  assert.match(offlineWords(undefined, 'dark', true), /Dashed boxes/);
});

test('a saved map is drawn from the address it was saved with, not a newer one', () => {
  const style = savedStyle([saved({ maxZoom: 12 })], false);
  const source = style.sources['saved-a'];
  assert.deepEqual(source.tiles, [TEMPLATE]);
  assert.equal(source.maxzoom, 12);
  assert.equal('glyphs' in style || 'sprite' in style, false);
  const ids = style.layers.map(layer => layer.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal('bounds' in savedStyle([saved({ bounds: FIJI })], false).sources['saved-a'], false);
});

type Handler = (url: string, count: number) => Response | Promise<Response>;
function server(handler: Handler) {
  const urls: string[] = [];
  let open = 0;
  const state = { urls, most: 0 };
  const fetch = async (url: string, init?: RequestInit) => {
    urls.push(url);
    state.most = Math.max(state.most, ++open);
    try {
      await new Promise(resolve => setImmediate(resolve));
      init?.signal?.throwIfAborted();
      if (url.endsWith('/planet')) return Response.json({ tiles: [TEMPLATE] });
      return await handler(url, urls.length);
    } finally {
      open--;
    }
  };
  return Object.assign(state, { fetch });
}
const tile = (bytes = 100) => new Response(new Uint8Array(bytes));
const AREA = { name: 'Camp', bounds: DENVER, maps: [{ kind: 'streets', maxZoom: 14 }] } as const;
const asking = { ...AREA, maps: [...AREA.maps] };
/** Waits for the downloads to come to rest, however they end. */
async function settled(downloads: OfflineDownloads) {
  while (downloads.maps.some(map => map.state === 'active'))
    await new Promise(resolve => setImmediate(resolve));
}
async function start(handler: Handler) {
  await deleteAppDatabases();
  const web = server(handler);
  const store = new OfflineStore();
  const downloads = new OfflineDownloads(store, { fetch: web.fetch, retryMs: 0 });
  await downloads.load();
  return { web, store, downloads };
}

test('a download saves every tile, four at a time at most, and keeps its address', async () => {
  const { web, store, downloads } = await start(url => (url.includes('/14/') ? new Response(null, { status: 404 }) : tile())); // prettier-ignore
  const area = await downloads.add(asking);
  await settled(downloads);
  const [map] = area.maps;
  assert.equal(map.state, 'done');
  assert.equal(map.done, countTiles(DENVER, 14));
  assert.ok(web.most <= PARALLEL);
  assert.equal(web.urls.length, map.tiles + 1);
  // A tile the map doesn't have counts as saved, so it isn't asked for again.
  assert.equal((await store.tile(map.id, [14, 3413, 6218]))!.byteLength, 0);
  assert.equal((await store.tile(map.id, [0, 0, 0]))!.byteLength, 100);
  assert.equal(await store.tile(map.id, [14, 0, 0]), undefined);
  assert.equal((await store.areas())[0].maps[0].template, TEMPLATE);
  await downloads.stop();
});

test('a download carries on after the app restarts, without fetching anything twice', async () => {
  const { store, downloads, web } = await start((_, count) => {
    if (count === 8) void downloads.stop();
    return tile();
  });
  const area = await downloads.add(asking);
  const { id, tiles } = area.maps[0];
  while (web.urls.length < 8) await new Promise(resolve => setImmediate(resolve));
  await downloads.stop();
  void store;

  const again = server(() => tile());
  const reopened = new OfflineStore();
  const next = new OfflineDownloads(reopened, { fetch: again.fetch, retryMs: 0 });
  await next.load();
  const before = next.maps[0].done;
  assert.ok(before > 0 && before < tiles, `${before} of ${tiles}`);
  assert.equal((await reopened.saved(id)).size, before);
  await next.run();
  assert.equal(next.maps[0].state, 'done');
  assert.equal(again.urls.length, tiles - before);
  assert.equal(next.maps[0].bytes, tiles * 100);
  await next.stop();
});

test('losing the connection says so, keeps what is saved, and carries on when it is back', async () => {
  let online = true;
  const { downloads, web } = await start((_, count) => {
    if (count > 6 && !online) throw new TypeError('Failed to fetch');
    if (count === 6) online = false;
    return tile();
  });
  const area = await downloads.add(asking);
  await settled(downloads);
  const [map] = area.maps;
  assert.equal(map.state, 'failed');
  assert.match(map.problem!, /connection was lost/);
  assert.ok(map.done > 0);
  const asked = web.urls.length;
  online = true;
  await downloads.resumeLost();
  await settled(downloads);
  assert.equal(map.state, 'done');
  assert.equal(map.problem, undefined);
  assert.ok(web.urls.length - asked <= map.tiles - 5);
  await downloads.stop();
});

test('pausing holds a download until it is resumed, and a busy server is a failure to retry', async () => {
  let busy = false;
  const { downloads, web } = await start(() => (busy ? new Response('', { status: 503 }) : tile()));
  const area = await downloads.add(asking);
  await downloads.pause(area);
  const asked = web.urls.length;
  await downloads.resumeLost();
  await downloads.run();
  assert.equal(web.urls.length, asked);
  assert.equal(area.maps[0].state, 'paused');
  busy = true;
  await downloads.resume(area);
  await settled(downloads);
  assert.match(area.maps[0].problem!, /not answering/);
  busy = false;
  await downloads.resume(area);
  await settled(downloads);
  assert.equal(area.maps[0].state, 'done');
  await downloads.stop();
});

test('a map that turns out over 50 MB stops there and cannot be retried', async () => {
  const { downloads } = await start(() => tile(9_000_000));
  const area = await downloads.add(asking);
  await settled(downloads);
  const [map] = area.maps;
  assert.equal(map.state, 'failed');
  assert.match(map.problem!, /50 MB limit/);
  assert.ok(map.bytes <= MAX_BYTES);
  await downloads.resume(area);
  assert.equal(map.state, 'failed');
  await downloads.stop();
});

test('a full browser is reported, and the count stays true to what was saved', async () => {
  const { store, downloads } = await start(() => tile());
  const put = store.putTile.bind(store);
  let left = 3;
  store.putTile = async (...args) => {
    if (left-- > 0) return put(...args);
    throw new DOMException('full', 'QuotaExceededError');
  };
  const area = await downloads.add(asking);
  await settled(downloads);
  assert.match(area.maps[0].problem!, /no room/);
  assert.equal(area.maps[0].done, (await store.saved(area.maps[0].id)).size);
  await downloads.stop();
});

test('deleting an area removes its tiles and leaves the others', async () => {
  const { store, downloads } = await start(() => tile());
  const first = await downloads.add(asking);
  const second = await downloads.add({ ...asking, name: 'Lake' });
  await settled(downloads);
  await downloads.rename(second, '  Ridge  ');
  await downloads.remove(first);
  assert.equal((await store.saved(first.maps[0].id)).size, 0);
  assert.equal((await store.saved(second.maps[0].id)).size, second.maps[0].tiles);
  assert.deepEqual(
    (await store.areas()).map(area => area.name),
    ['Ridge'],
  );
  await downloads.stop();
});

test('sampling asks for a few tiles and says when the map has nothing there', async () => {
  const web = server(() => new Response(null, { status: 404 }));
  const signal = new AbortController().signal;
  const result = await sampleArea('topo', FIJI, 16, web.fetch, signal);
  assert.equal(result.covered, false);
  assert.ok(web.urls.length <= 8);
  assert.ok(web.urls.every(url => url.startsWith('https://basemap.nationalmap.gov/')));
});

test('the local data wipe deletes saved maps, even while another tab has them open', async () => {
  const { downloads, store } = await start(() => tile());
  await downloads.add(asking);
  await settled(downloads);
  const memory = { length: 0, key: () => null, removeItem() {} };
  // The store is left open here, as another tab's would be. It closes when asked to.
  await eraseLocalData({ local: memory, session: memory, deleteDatabase: deleteAppDatabases });
  await assert.rejects(store.areas(), /closed/);
  const fresh = new OfflineStore();
  assert.deepEqual(await fresh.areas(), []);
  fresh.close();
});
