/*
 * Presence service worker.
 *
 * The app is a single page that renders from localStorage, so "offline" means:
 * keep one copy of the app shell plus its hashed assets, then serve that copy
 * when the network is gone. Bump VERSION when the caching strategy changes;
 * for a normal deploy it is not needed, because navigations are network-first
 * and asset filenames are content-hashed.
 */
const VERSION = "v1";

const SHELL_CACHE = `presence-shell-${VERSION}`;
const ASSET_CACHE = `presence-assets-${VERSION}`;
const FONT_CACHE = `presence-fonts-${VERSION}`;
const CACHES = [SHELL_CACHE, ASSET_CACHE, FONT_CACHE];

/** Public files that never change name, so they can be precached up front. */
const CORE = [
  "/manifest.webmanifest",
  "/favicon.svg",
  "/favicon.ico",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      await Promise.all(CORE.map((url) => shell.add(url).catch(() => undefined)));

      // The entry HTML names the current bundle, so precache exactly those
      // files. Hashes guarantee they belong to this build.
      try {
        const response = await fetch("/", { cache: "reload" });
        const html = await response.text();
        await shell.put(
          "/",
          new Response(html, {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        );
        const assets = [
          ...new Set([...html.matchAll(/["'(](\/assets\/[^"'()]+)/g)].map((match) => match[1])),
        ];
        const assetsCache = await caches.open(ASSET_CACHE);
        await Promise.all(assets.map((url) => assetsCache.add(url).catch(() => undefined)));
      } catch {
        // Offline during install: the runtime handlers will fill these in later.
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => !CACHES.includes(name)).map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
      event.respondWith(cacheFirst(FONT_CACHE, request));
    }
    return;
  }

  // There is no API today. If one ever appears, do not cache it by accident.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(navigation(request));
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(ASSET_CACHE, request));
    return;
  }

  event.respondWith(networkFirst(SHELL_CACHE, request));
});

/** Fresh HTML when online, last known shell when not. */
async function navigation(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put("/", response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match("/")) ?? Response.error();
  }
}

/** Hashed files never change, so the cached copy is always correct. */
async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") cache.put(request, response.clone());
  return response;
}

async function networkFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) ?? Response.error();
  }
}
