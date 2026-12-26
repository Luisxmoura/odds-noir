// Service Worker PWA do Prognostik (0 € · Offline-ready · Dados sempre frescos)
const CACHE = 'prognostik-static-v11';
const EMOJI_CACHE = 'prognostik-emoji-v2';
const STATIC_ASSETS = [
  './styles.css?v=10',
  './app.js?v=10',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(STATIC_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== EMOJI_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Ícones 3D Microsoft Fluent & fallback Apple (jsDelivr): cache-first permanente (0ms + offline no Android)
  if (
    url.origin === 'https://cdn.jsdelivr.net' &&
    (url.pathname.startsWith('/gh/microsoft/fluentui-emoji@main/assets/') ||
     url.pathname.startsWith('/npm/emoji-datasource-apple@15.1.2/'))
  ) {
    e.respondWith(
      caches.open(EMOJI_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => fetch(req))
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // HTML e feeds *.json: sempre network-first (dados ao vivo!)
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('.json')) {
    e.respondWith(
      fetch(req).catch(() => caches.match(req))
    );
    return;
  }

  // CSS / JS / ícones / manifest: stale-while-revalidate
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const net = fetch(req).then((res) => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
