// Service Worker minimal : valide les critères d'installation PWA.
// Il ne met rien en cache — l'application doit toujours servir la dernière
// version et pointer vers le domaine officiel le plus récent.
const CACHE_NAME = "purstream-pwa-v2";

self.addEventListener("install", () => {
  self.skipWaiting();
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

self.addEventListener("fetch", () => {
  // Aucune interception : tout part directement au réseau.
});
