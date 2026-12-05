const CACHE_NAME = "bgn-app-shell-v2";
const PRECACHE_URLS = ["/manifest.webmanifest", "/icons/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Never intercept HTTP 206 Range streams, API routes, WASM pthread workers (/cores/),
  // document navigations (so COOP/COEP headers always come fresh from server), or external CDNs
  if (
    req.method !== "GET" ||
    req.mode === "navigate" ||
    req.headers.has("range") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/cores/") ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  event.respondWith(
    fetch(req).catch(() =>
      caches.match(req).then((cached) => cached || Response.error())
    )
  );
});
