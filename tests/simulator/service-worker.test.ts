import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../agents/web/service-worker.js', import.meta.url), 'utf8');
const SCOPE = 'https://reapermesh.com/web/';
const FILES = ['index.html', 'assets/main-1a2b.js', 'icon.svg'];
type Handler = (event: Record<string, unknown>) => void;

/** The worker with a small stand-in for the browser's cache and network. */
function start(version = 'new', stores = new Map<string, Map<string, string>>()) {
  const handlers: Record<string, Handler> = {};
  const network = { up: true, asked: [] as string[], status: 200 };
  const open = (name: string) => {
    const store = stores.get(name) ?? new Map<string, string>();
    stores.set(name, store);
    return {
      addAll: async (requests: { url: string }[]) =>
        requests.forEach(({ url }) => store.set(url, `${name} ${url}`)),
      match: async (url: string) => store.get(url),
    };
  };
  const text = source
    .replace("'__VERSION__'", JSON.stringify(version))
    .replace("'__FILES__'", JSON.stringify(FILES));
  runInNewContext(text, {
    URL,
    setTimeout,
    clearTimeout,
    self: {
      registration: { scope: SCOPE },
      addEventListener: (name: string, handler: Handler) => (handlers[name] = handler),
    },
    Request: class {
      url: string;
      constructor(url: string) {
        this.url = url;
      }
    },
    Response: { error: () => 'failed' },
    caches: {
      open: async (name: string) => open(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      match: async (url: string) =>
        [...stores.values()].map(store => store.get(url)).find(row => row !== undefined),
    },
    fetch: async ({ url }: { url: string }) => {
      network.asked.push(url);
      if (!network.up) throw new TypeError('offline');
      return { url, status: network.status };
    },
  });
  const life = async (name: string) => {
    let work: unknown;
    handlers[name]({ waitUntil: (promise: unknown) => (work = promise) });
    await work;
  };
  /** Undefined when the worker leaves the request to the browser. */
  const ask = (url: string, { mode = 'cors', method = 'GET' } = {}) => {
    let answer: Promise<unknown> | undefined;
    handlers.fetch({
      request: { url, mode, method },
      respondWith: (promise: Promise<unknown>) => (answer = promise),
    });
    return answer;
  };
  return { stores, network, life, ask };
}

test('the page opens from the kept files without internet, and from the web with it', async () => {
  const worker = start();
  await worker.life('install');
  const online = await worker.ask(`${SCOPE}?a=1#map`, { mode: 'navigate' });
  assert.equal((online as { status: number }).status, 200);
  worker.network.up = false;
  const kept = await worker.ask(SCOPE, { mode: 'navigate' });
  assert.equal(kept, `reaper-mesh-web-new ${SCOPE}index.html`);
  assert.match(String(await worker.ask(`${SCOPE}icon.svg`)), /icon\.svg$/);
});

test('built files come from the kept copy without asking the web', async () => {
  const worker = start();
  await worker.life('install');
  assert.match(String(await worker.ask(`${SCOPE}assets/main-1a2b.js`)), /main-1a2b/);
  assert.deepEqual(worker.network.asked, []);
});

test('it never answers for firmware, the installer, maps or anything that is sent', async () => {
  const worker = start();
  await worker.life('install');
  for (const url of [
    'https://reapermesh.com/flash/',
    'https://reapermesh.com/flash/firmware/heltec-v4.bin',
    'https://reapermesh.com/',
    `${SCOPE}service-worker.js`,
    'https://tiles.openfreemap.org/planet',
    'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/0/0/0',
  ])
    assert.equal(worker.ask(url), undefined, url);
  assert.equal(worker.ask('https://reapermesh.com/flash/', { mode: 'navigate' }), undefined);
  assert.equal(worker.ask(SCOPE, { method: 'POST' }), undefined);
});

test('a new version clears the old one and leaves other caches alone', async () => {
  const stores = new Map([
    ['reaper-mesh-web-old', new Map([['a', 'b']])],
    ['something-else', new Map([['a', 'b']])],
  ]);
  const worker = start('new', stores);
  await worker.life('install');
  assert.ok(stores.has('reaper-mesh-web-old'), 'kept until every tab of it has closed');
  await worker.life('activate');
  assert.deepEqual([...stores.keys()], ['something-else', 'reaper-mesh-web-new']);
});
