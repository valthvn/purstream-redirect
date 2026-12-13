// Service Worker : rend la PWA installable et garde le shell en cache
// (stale-while-revalidate) pour qu'un lancement hors-ligne ou un cache
// HTTP évincé ouvre quand même l'écran Purstream, qui retente ensuite
// l'API. /api/* n'est jamais mis en cache : la résolution reste fraîche.
const CACHE_NAME = "purstream-shell-v1";
const PRECACHE_URLS = [
  "/",
  "/app.css",
  "/app.js",
  "/manifest.json",
  "/android-chrome-192x192.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(PRECACHE_URLS);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  const isShell =
    request.mode === "navigate" ||
    url.pathname === "/index.html" ||
    PRECACHE_URLS.includes(url.pathname);
  if (!isShell) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true });
      const network = fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone()).catch(() => {});
        return response;
      });
      if (cached) {
        network.catch(() => {});
        return cached;
      }
      return network;
    })(),
  );
});
