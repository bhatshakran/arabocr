/* Generated manifest is written only after a successful production build. */
importScripts("./precache-manifest.js");
const PREFIX = "mutalaah-shell-";
const CACHE_NAME = PREFIX + self.MUTALAAH_BUILD;
const scope = self.registration.scope;
const SHELL = self.MUTALAAH_PRECACHE.map((path) => new URL(path, scope).href);
const SHELL_SET = new Set(SHELL);
const INDEX = new URL("index.html", scope).href;
self.addEventListener("install", (event) => {
  // An incomplete first download must never be advertised as an offline-ready app.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      for (let i = 0; i < SHELL.length; i += 20) {
        await cache.addAll(SHELL.slice(i, i + 20).map((url) => new Request(url, { cache: "reload" })));
      }
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => (name.startsWith(PREFIX) || name.startsWith("mutaala-shell-")) && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || !url.href.startsWith(scope) || url.pathname.startsWith(new URL("api/", scope).pathname)) return;
  // Prefer the current deployed app document. Fall back to the last complete
  // offline shell only when the network is unavailable. This prevents an older
  // service-worker cache from hiding a newly deployed /app/ entry document.
  if (request.mode === "navigate" && [new URL("./",scope).pathname, new URL("index.html",scope).pathname].includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request, { cache: "no-store" });
        if (response && response.ok) {
          await cache.put(INDEX, response.clone());
          return response;
        }
      } catch (error) {
        // Offline: use the last fully cached application shell below.
      }
      const cached = await cache.match(INDEX);
      return cached || Response.error();
    })());
    return;
  }
  // Match only release assets; don't cache PDFs, API responses, credentials, or user content.
  if (!SHELL_SET.has(url.href)) return;
  event.respondWith(caches.open(CACHE_NAME).then(async (cache) => (await cache.match(request)) || fetch(request)));
});
