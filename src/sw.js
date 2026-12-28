// Lets the app open without a signal. vite.config.ts fills in the file list at build time.
const APP = 'zugblick-app-__VERSION__';
const MAP = 'zugblick-map';
const FILES = __FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP).then((box) => box.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('zugblick-app-') && name !== APP) await caches.delete(name);
    await self.clients.claim();
  })());
});

const keep = async (name, request, response, limit) => {
  if (!response.ok) return;
  const box = await caches.open(name);
  await box.put(request, response);
  if (!limit) return;
  const all = await box.keys();
  for (const old of all.slice(0, Math.max(0, all.length - limit))) await box.delete(old);
};

/** The page itself: the newest version, or the kept one when the network is slow or gone. */
async function page(request) {
  const kept = await caches.match('./', { cacheName: APP, ignoreVary: true });
  const live = fetch(request);
  if (!kept) return live;
  const slow = new Promise((done) => setTimeout(() => done(kept), 4000));
  return Promise.race([live.then((r) => (r.ok ? r : kept), () => kept), slow]);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === location.origin) return event.respondWith(page(request));
  if (url.origin === location.origin) {
    if (url.pathname.endsWith('/history.json')) {
      // Changes monthly, so the kept copy is only for when the network fails.
      return event.respondWith(fetch(request).then((r) => { event.waitUntil(keep(MAP, request, r.clone())); return r; }, async () => (await caches.match(request, { ignoreVary: true })) ?? Response.error()));
    }
    return event.respondWith(caches.match(request, { cacheName: APP, ignoreVary: true }).then((hit) => hit ?? fetch(request)));
  }
  // The plain map around places you have looked at. OpenFreeMap allows this. Live data is never kept here.
  if (url.host === 'tiles.openfreemap.org')
    event.respondWith(fetch(request).then((r) => { event.waitUntil(keep(MAP, request, r.clone(), 400)); return r; }, async () => (await caches.match(request, { ignoreVary: true })) ?? Response.error()));
});
