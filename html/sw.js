// Service Worker for Local-First ToDo PWA:
// - Versioned atomic precaching of all app shell assets (relative to registration scope)
// - Offline-first navigation and static asset serving
// - Strict pass-through for GitHub API (cross-origin), non-GET requests, and out-of-scope URLs
// - Safe update handover via SKIP_WAITING message

const CACHE_VERSION = "1.3.9";
const CACHE_PREFIX = "pwa-todo-app-v";
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./css/reset.css",
  "./css/app.css",
  "./js/main.js",
  "./js/domain/assets.js",
  "./js/domain/groups.js",
  "./js/domain/handover.js",
  "./js/domain/markdown.js",
  "./js/domain/merge.js",
  "./js/domain/recurrence.js",
  "./js/storage/db.js",
  "./js/storage/imagePipeline.js",
  "./js/storage/settings.js",
  "./js/storage/todoStore.js",
  "./js/sync/bootstrap.js",
  "./js/sync/githubClient.js",
  "./js/sync/syncEngine.js",
  "./js/sync/syncScheduler.js",
  "./js/ui/fallbackModal.js",
  "./js/ui/groupSidebar.js",
  "./js/ui/pointerReorder.js",
  "./js/ui/qrHandoverModal.js",
  "./js/ui/settingsModal.js",
  "./js/ui/taskList.js",
  "./js/vendor/qr/index.js",
  "./js/vendor/qr/decode.js",
];

/**
 * Determine whether a fetch request belongs to this PWA's cacheable static app shell.
 * Cross-origin calls (such as https://api.github.com), non-GET writes, and requests
 * outside the Service Worker scope are always bypassed.
 * @param {Request} request
 * @param {string} scope
 * @param {string} origin
 * @returns {boolean}
 */
function shouldHandleRequest(request, scope, origin) {
  if (!request || request.method !== "GET") {
    return false;
  }
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.origin !== origin) {
    return false;
  }
  const scopeNoTrailingSlash = scope.endsWith("/") ? scope.slice(0, -1) : scope;
  if (!url.href.startsWith(scope) && url.href !== scopeNoTrailingSlash) {
    return false;
  }
  return true;
}

/**
 * Look up a cached response in the active version cache first, then fall back to any
 * other app-owned cache bucket before hitting the network (prevents stalls during updates).
 * @param {Request | string} request
 * @returns {Promise<Response | undefined>}
 */
async function matchAppCache(request) {
  const activeCache = await caches.open(CACHE_NAME);
  const hit = await activeCache.match(request, { ignoreSearch: true });
  if (hit) {
    return hit;
  }
  const keys = await caches.keys();
  for (const key of keys) {
    if (key === CACHE_NAME || !key.startsWith(CACHE_PREFIX)) {
      continue;
    }
    const olderCache = await caches.open(key);
    const fallbackHit = await olderCache.match(request, { ignoreSearch: true });
    if (fallbackHit) {
      return fallbackHit;
    }
  }
  return undefined;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const scope = self.registration?.scope ?? `${self.location.origin}/`;
  if (!shouldHandleRequest(event.request, scope, self.location.origin)) {
    return;
  }

  if (event.request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cachedIndex =
          (await matchAppCache("./index.html")) ||
          (await matchAppCache(event.request));
        if (cachedIndex) {
          return cachedIndex;
        }
        try {
          return await fetch(event.request);
        } catch {
          return new Response("Offline", {
            status: 503,
            statusText: "Offline",
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await matchAppCache(event.request);
      if (cached) {
        return cached;
      }
      try {
        const response = await fetch(event.request);
        if (response && response.ok && response.type === "basic") {
          const activeCache = await caches.open(CACHE_NAME);
          void activeCache.put(event.request, response.clone());
        }
        return response;
      } catch {
        return new Response("Offline", {
          status: 503,
          statusText: "Offline",
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
    })(),
  );
});
