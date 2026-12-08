/**
 * NyAnime App Shell Service Worker
 * - Static hashed chunks (/_next/static/*): cache-first
 * - API, stream proxy, auth, and third-party APIs: network-only
 * - App shell navigations: network-first
 */

const CACHE_VERSION = 'v4';
const STATIC_CACHE = `nyanime-static-${CACHE_VERSION}`;

const NO_CACHE_PATTERNS = [
  /\/api\//,
  /\/stream/,
  /\/aniwatch/,
  /\/torrent-stream/,
  /\.m3u8/,
  /\.ts(\?|$)/,
  /\/__\/auth/,
  /graphql\.anilist\.co/,
  /api\.jikan\.moe/,
  /identitytoolkit\.googleapis\.com/,
  /securetoken\.googleapis\.com/,
  /firestore\.googleapis\.com/,
  /apis\.google\.com/,
  /accounts\.google\.com/,
];

function shouldSkipCache(url) {
  return NO_CACHE_PATTERNS.some((p) => p.test(url));
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== STATIC_CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (shouldSkipCache(request.url)) return;

  if (request.url.includes('/_next/static/')) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const network = await fetch(request);
        if (network.ok) cache.put(request, network.clone());
        return network;
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/notifications';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
