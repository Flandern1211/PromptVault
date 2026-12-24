/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Service Worker entry point, compiled to a standalone static/sw.js (see vite.config.ts).
// Caches static assets and previously-viewed prompt API responses so the app remains
// usable offline (FR-009), per specs/004-mobile-responsive-ui.
//
// Typed against a minimal ambient ServiceWorkerGlobalScope shim (see below) rather than
// pulling in the full `webworker` lib, which would conflict with the `DOM` lib the rest
// of src/web/static/ts/** relies on (both declare an incompatible global `self`).

interface MinimalCache {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  keys(): Promise<readonly Request[]>;
  delete(request: Request | string): Promise<boolean>;
}

interface MinimalCacheStorage {
  open(cacheName: string): Promise<MinimalCache>;
  keys(): Promise<string[]>;
  delete(cacheName: string): Promise<boolean>;
}

interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface MinimalMessageSource {
  postMessage(message: unknown): void;
}

interface ExtendableMessageEvent extends Event {
  readonly data: unknown;
  readonly source: MinimalMessageSource | null;
  waitUntil?(promise: Promise<unknown>): void;
}

declare const self: {
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: ExtendableMessageEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
};

declare const caches: MinimalCacheStorage;

declare const __BUILD_ID__: string;
const STATIC_CACHE = `promptvault-static-${__BUILD_ID__}`;
const API_CACHE = `promptvault-api-${__BUILD_ID__}`;
const CURRENT_CACHES = [STATIC_CACHE, API_CACHE];

// Covers prompts (incl. per-prompt version history/diff sub-routes), categories,
// and tags — the read data the app needs to stay usable offline, not just the
// prompt list itself (FR-009: "previously-viewed prompts" implies the
// categories/tags used to browse and filter them too).
const CACHEABLE_API_PATH_PATTERN = /^\/api\/(prompts|categories|tags)(\/|$)/;

function isCacheablePromptApiRequest(request: Request, url: URL): boolean {
  return request.method === 'GET' && CACHEABLE_API_PATH_PATTERN.test(url.pathname);
}

function isNavigationRequest(request: Request): boolean {
  return request.mode === 'navigate';
}

// Locale files are fetched lazily and dynamically by i18next-http-backend at
// runtime (loadPath: '/static/locales/{{lng}}.json' in utils/i18n.ts) — they
// aren't referenced via a <script>/<link> tag the HTML-scraping precache
// below can discover, so without listing them explicitly here, a language
// the user never actually switched to while online (e.g. they only ever used
// the browser-detected default) silently fails to switch offline. Keep in
// sync with `supportedLngs` in utils/i18n.ts.
const SUPPORTED_LOCALES = ['en', 'fr', 'es', 'de', 'zh-CN'];

// A page that registers this Service Worker for the first time is never
// controlled by it (SW spec) — none of that page's own fetches (its own HTML,
// JS/CSS bundle) go through our `fetch` handler below, so without this
// precache step a first-ever visit leaves the offline caches empty and the
// app is completely broken the moment connectivity drops, even though the
// user just viewed it while online. Offline access is scoped to the library
// (`/` and its Favorites, Shared with me and Skills views, which share one
// shell) — secondary pages (Import/Export, Manage Categories/Tags, Backup
// Management) require connectivity and are blocked client-side rather than
// precached, so only the library pages need warming here.
const LIBRARY_VIEW_PATHS = ['/favorites', '/shared', '/skills'];

function collectStaticAssetUrls(html: string, assetUrls: Set<string>): void {
  const attrPattern = /(?:src|href)="(\/static\/[^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(html)) !== null) {
    const assetUrl = match[1];
    if (assetUrl) {
      assetUrls.add(assetUrl);
    }
  }
}

// Warm one extra library view. Best-effort: a redirect (Shared with me in
// anonymous mode goes back to `/`, a signed-out visit goes to login) must not
// be cached under the view's address, because a navigation cannot be answered
// with a redirected response.
async function precacheLibraryView(
  cache: MinimalCache,
  path: string,
  assetUrls: Set<string>
): Promise<void> {
  try {
    const response = await fetch(path);
    if (!response.ok || response.redirected) {
      return;
    }
    await cache.put(path, response.clone());
    collectStaticAssetUrls(await response.text(), assetUrls);
  } catch {
    // Best-effort: one view failing must not block the others or the install.
  }
}

async function precacheShell(): Promise<void> {
  const cache = await caches.open(STATIC_CACHE);
  const pageResponse = await fetch('/');
  // A signed-out visit redirects / to /auth/login; a redirected login page
  // must never be cached as the app shell under "/".
  if (!pageResponse.ok || pageResponse.redirected) {
    return;
  }
  await cache.put('/', pageResponse.clone());

  const assetUrls = new Set<string>();
  collectStaticAssetUrls(await pageResponse.text(), assetUrls);
  await Promise.all(LIBRARY_VIEW_PATHS.map((path) => precacheLibraryView(cache, path, assetUrls)));

  for (const locale of SUPPORTED_LOCALES) {
    assetUrls.add(`/static/locales/${locale}.json`);
  }

  await Promise.all(
    Array.from(assetUrls).map(async (assetUrl) => {
      try {
        const response = await fetch(assetUrl, { cache: 'no-cache' });
        if (response.ok) {
          await cache.put(assetUrl, response);
        }
      } catch {
        // Best-effort: a single missing/failed asset shouldn't block install.
      }
    })
  );
}

self.addEventListener('install', (event) => {
  void self.skipWaiting();
  event.waitUntil(precacheShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => !CURRENT_CACHES.includes(name))
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function fetchAndCache(
  request: Request,
  cache: MinimalCache,
  options?: RequestInit
): Promise<Response> {
  const response = await fetch(request, options);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function cacheFirst(request: Request): Promise<Response> {
  const cache = await caches.open(STATIC_CACHE);
  return (await cache.match(request)) ?? fetchAndCache(request, cache);
}

function staleWhileRevalidate(event: FetchEvent): void {
  const cache = caches.open(STATIC_CACHE);
  const cached = cache.then((opened) => opened.match(event.request));
  const refresh = cache.then((opened) =>
    fetchAndCache(event.request, opened, { cache: 'no-cache' })
  );

  event.waitUntil(refresh.catch(() => undefined));
  event.respondWith(cached.then((response) => response ?? refresh));
}

async function networkFirst(request: Request, cacheName: string): Promise<Response> {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    const directives =
      response.headers
        .get('Cache-Control')
        ?.toLowerCase()
        .split(',')
        .map((value) => value.trim()) ?? [];
    // Never cache a followed redirect (e.g. an expired session's 302 to
    // /auth/login) under the page address the user actually requested, or
    // explicitly non-cacheable HTML (such as the theme-specific sign-in page).
    const nonCacheablePage = isNavigationRequest(request) && directives.includes('no-store');
    if (response.ok && !response.redirected && !nonCacheablePage) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) {
      return cached;
    }
    throw error;
  }
}

// A prompt address (/prompts/7, /favorites/prompts/7, …) is the page of its
// view with a prompt selected (014-library-reading-pane).
const PROMPT_ADDRESS_PATTERN = /^\/(?:(favorites|shared)\/)?prompts\/[^/]+$/;

// Offline, an address never loaded as a page falls back to the cached view
// page: the client reads the prompt from the address and loads it from the API
// cache, or says it is unavailable. Prompt pages need no precaching this way.
async function navigationResponse(request: Request, url: URL): Promise<Response> {
  try {
    return await networkFirst(request, STATIC_CACHE);
  } catch (error) {
    const address = PROMPT_ADDRESS_PATTERN.exec(url.pathname);
    if (address) {
      const cache = await caches.open(STATIC_CACHE);
      const viewPage = await cache.match(address[1] ? `/${address[1]}` : '/');
      if (viewPage) {
        return viewPage;
      }
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Cache navigations (the HTML page itself) so a reload while offline has a
  // shell to fall back to, instead of the browser's own offline network error.
  if (isNavigationRequest(request)) {
    event.respondWith(navigationResponse(request, url));
    return;
  }

  if (
    request.method === 'GET' &&
    url.origin === location.origin &&
    url.pathname.startsWith('/static/')
  ) {
    if (url.pathname.startsWith('/static/dist/')) {
      event.respondWith(cacheFirst(request));
    } else {
      staleWhileRevalidate(event);
    }
    return;
  }

  if (isCacheablePromptApiRequest(request, url)) {
    event.respondWith(networkFirst(request, API_CACHE));
  }
});

// Clears the cached prompt API responses on logout so a subsequent user signing
// in on the same device can't be served a previous user's cached data (FR-009's
// offline cache must not leak data across sessions on shared devices).
async function clearApiCache(): Promise<void> {
  const cache = await caches.open(API_CACHE);
  const keys = await cache.keys();
  await Promise.all(keys.map((key) => cache.delete(key)));
}

self.addEventListener('message', (event) => {
  if (event.data === 'clear-api-cache') {
    void clearApiCache().then(() => {
      event.source?.postMessage('cache-cleared');
    });
  }
});

export {};
