// Alles, was einmal geladen wurde, liegt danach auf dem Gerät: schneller Start, auch ohne Internet.
const KEEP = 'fest-1', SOFT = 'app-1', scope = new URL('./', self.location).pathname;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== KEEP && k !== SOFT) await caches.delete(k);
  await self.clients.claim();
})()));

const put = async (name, req, res) => {
  if (!res.ok || res.status !== 200) return;
  const c = await caches.open(name);
  await c.put(req, res);
  // alte Programmteile früherer Fassungen wegräumen
  if (name === KEEP) { const old = (await c.keys()).filter((q) => q.url.includes('/assets/')); for (const q of old.slice(0, Math.max(0, old.length - 40))) await c.delete(q); }
};
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || !u.pathname.startsWith(scope) || e.request.headers.has('range')) return;
  const path = u.pathname.slice(scope.length);
  // Namen mit Prüfsumme, Modelle und Rechenkern ändern sich nie
  if (/^(assets|models|wasm)\//.test(path)) {
    e.respondWith((async () => {
      const hit = await caches.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      e.waitUntil(put(KEEP, e.request, res.clone()).catch(() => undefined));
      return res;
    })());
    return;
  }
  const net = fetch(e.request);
  e.waitUntil(net.then((res) => put(SOFT, e.request, res.clone())).catch(() => undefined));
  if (e.request.mode === 'navigate') {
    // Neueste Fassung, aber höchstens 2 Sekunden warten
    e.respondWith((async () => {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      if (!hit) return net;
      return Promise.race([net.catch(() => hit), new Promise((ok) => setTimeout(() => ok(hit), 2000))]);
    })());
    return;
  }
  // Bilder und Kopfvorlage: sofort aus dem Speicher, im Hintergrund auffrischen
  e.respondWith(caches.match(e.request).then((hit) => hit || net));
});
