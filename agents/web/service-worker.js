// Keeps the web app's own files, so it opens without internet. The build fills in the two lines
// below (see vite.config.ts) and the page registers it (offline-app.ts). It only ever answers for
// those files: the firmware installer, firmware and maps are not its business.
const VERSION = '__VERSION__';
const FILES = '__FILES__';

const PREFIX = 'reaper-mesh-web-';
const CACHE = PREFIX + VERSION;
/** A network that hangs, as at the edge of coverage, shouldn't keep the app from opening. */
const NETWORK_MS = 4000;
const urls = FILES.map(file => new URL(file, self.registration.scope).href);

self.addEventListener('install', event => {
  // All of them or none. It then waits until every open tab of the old version has closed.
  event.waitUntil(
    caches
      .open(CACHE)
      .then(cache => cache.addAll(urls.map(url => new Request(url, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(names =>
        Promise.all(
          names
            .filter(name => name.startsWith(PREFIX) && name !== CACHE)
            .map(name => caches.delete(name)),
        ),
      ),
  );
});

/** From any version kept here, since a new page can already be open while the old worker runs. */
const kept = url => caches.match(url, { ignoreVary: true });

/** The newest page while there is internet, and the one kept here without it. */
async function page(request, url) {
  let timer;
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), NETWORK_MS);
      }),
    ]);
    if (response.status < 500) return response;
  } catch {
    // Offline.
  } finally {
    clearTimeout(timer);
  }
  const cache = await caches.open(CACHE);
  return (await cache.match(url, { ignoreVary: true })) ?? fetch(request);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  url.search = url.hash = '';
  if (url.href === scope.href) url.pathname += 'index.html';
  if (request.mode === 'navigate') {
    if (urls.includes(url.href)) event.respondWith(page(request, url.href));
    return;
  }
  // Built files carry a hash of what's in them in their name, so a kept one is never out of date.
  if (url.pathname.startsWith(`${scope.pathname}assets/`))
    event.respondWith(kept(url.href).then(response => response ?? fetch(request)));
  else if (urls.includes(url.href))
    event.respondWith(fetch(request).catch(async () => (await kept(url.href)) ?? Response.error()));
});
