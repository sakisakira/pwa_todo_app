// Minimal Service Worker scaffold.
// Full offline caching and update strategy will be implemented in Phase 10.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
