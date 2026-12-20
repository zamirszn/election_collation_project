/* Election Collation service worker.
 *
 * Scope: the whole origin (/service-worker.js is served from the root with
 * Service-Worker-Allowed: /). Plain JS, no build step.
 *
 * What it does:
 *   - precaches the offline fallback page and the static shell the agent pages
 *     need (CSS, the offline queue script, icons, manifest);
 *   - for navigations under /agent/, tries the network first, stores only a
 *     successful same-origin HTML response, and falls back to the cached page
 *     and then to /offline/;
 *   - for /static/ assets, serves from cache first and fills the cache on a
 *     miss (versioned cache name is the invalidation mechanism).
 *
 * Privacy trade-off:
 *   Agent pages are cached on this device only, in the browser's CacheStorage.
 *   They can contain a signed-in agent's polling unit and queue state, and
 *   CacheStorage is shared by anyone using the same browser profile. We never
 *   cache admin/officer pages, private media (/files/, /media), /login,
 *   /logout or /healthz, we skip redirected responses (an expired session
 *   bounced to /login/ must not be stored under /agent/), and we skip any
 *   response marked Cache-Control: no-store. Logout is a POST redirect that is
 *   deliberately left alone; a future improvement is to delete PAGES_CACHE
 *   when the browser next navigates to /login/ (the next sign-in), and
 *   bumping VERSION drops the old caches on activate.
 */

const VERSION = "v1";
const CACHE_PREFIX = "collation-";
const SHELL_CACHE = `${CACHE_PREFIX}shell-${VERSION}`;
const PAGES_CACHE = `${CACHE_PREFIX}pages-${VERSION}`;

const OFFLINE_URL = "/offline/";

// Plain static names (no content hashes): collectstatic keeps these paths.
const PRECACHE_URLS = [
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/static/css/app.css",
  "/static/css/agent.css",
  "/static/js/agent-queue.js",
  "/static/icons/icon-192.png",
  "/static/icons/icon-512.png",
  "/static/icons/icon.svg",
];

// Never intercepted: Django admin, private media, auth and health checks.
const BYPASS_PREFIXES = [
  "/admin",
  "/django-admin",
  "/files/",
  "/media",
  "/login",
  "/logout",
  "/healthz",
];

const OFFLINE_FALLBACK_HTML =
  '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
  '<p>You are offline. <button onclick="location.reload()">Try again</button></p>';

function isBypassed(pathname) {
  return BYPASS_PREFIXES.some((prefix) => {
    if (pathname === prefix) return true;
    if (prefix.endsWith("/")) return pathname.startsWith(prefix);
    return pathname.startsWith(prefix + "/");
  });
}

function isCacheable(response) {
  if (!response) return false;
  if (response.status !== 200 || response.type !== "basic") return false;
  // Do not store a redirect target (e.g. /login/) under the requested URL.
  if (response.redirected) return false;
  const cacheControl = response.headers.get("Cache-Control") || "";
  if (/\bno-store\b/i.test(cacheControl)) return false;
  return true;
}

self.addEventListener("install", (event) => {
  const requests = PRECACHE_URLS.map((url) => new Request(url, { cache: "reload" }));
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(requests))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith(CACHE_PREFIX) &&
                key !== SHELL_CACHE &&
                key !== PAGES_CACHE
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function cacheFirstStatic(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

async function networkFirstAgentPage(request) {
  const pages = await caches.open(PAGES_CACHE);
  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      await pages.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await pages.match(request);
    if (cached) return cached;

    const offline = await caches.match(OFFLINE_URL);
    if (offline) return offline;

    return new Response(OFFLINE_FALLBACK_HTML, {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassed(url.pathname)) return;

  if (request.mode === "navigate" && (url.pathname === "/agent" || url.pathname.startsWith("/agent/"))) {
    event.respondWith(networkFirstAgentPage(request));
    return;
  }

  if (url.pathname === OFFLINE_URL) {
    event.respondWith(cacheFirstStatic(request));
    return;
  }

  if (url.pathname.startsWith("/static/")) {
    event.respondWith(cacheFirstStatic(request));
  }
});
