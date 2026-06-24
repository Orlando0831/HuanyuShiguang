/* 环宇拾光 · Service Worker：缓存应用外壳以支持离线启动。
   注意：/api/* 永不缓存，始终走网络（保证数据同步实时、离线时自动回退到本地）。 */
const CACHE = 'wanderlight-v4';
const SHELL = [
  './', './index.html', './styles.css', './js/app.js',
  './vendor/d3.min.js', './vendor/topojson-client.min.js',
  './data/world-110m.js', './data/cities.js', './data/admin1.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // API 走网络（同步 / 媒体上传下载）；非 GET 不拦截
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cached = await caches.match(e.request);
    if (cached) return cached;
    try {
      const resp = await fetch(e.request);
      if (resp && resp.ok && url.origin === location.origin) {
        const clone = resp.clone();
        caches.open(CACHE).then((c) => c.put(e.request, clone)).catch(() => {});
      }
      return resp;
    } catch (err) {
      return cached || Response.error();
    }
  })());
});
