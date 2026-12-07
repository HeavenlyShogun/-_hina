const SW_VERSION = 'v3';
const SHELL_CACHE = `hina-pwa-shell-${SW_VERSION}`;
const ASSET_CACHE = `hina-pwa-assets-${SW_VERSION}`;
const CACHE_PREFIX = 'hina-pwa-';
const MAX_ASSET_CACHE_ENTRIES = 80;

const PRECACHE_RELATIVE_PATHS = [
  'index.html',
  'favicon.svg',
  'manifest.json',
];

const STATIC_ROOT_ALLOWLIST = new Set([
  'favicon.svg',
  'apple-touch-icon.png',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
  'og-image.png',
  'manifest.json',
  'robots.txt',
  'score-library-manifest.json',
]);

const HASHED_ASSET_PATTERN = /^assets\/[A-Za-z0-9._-]+\.(js|css|svg|png|jpg|jpeg|webp|woff2?)$/u;
const SCORE_LIBRARY_ASSET_PATTERN = /^score-library\/slim-json\/[A-Za-z0-9._-]+\.json$/u;

const NETWORK_FIRST_STATIC_PATHS = new Set([
  'manifest.json',
  'score-library-manifest.json',
]);

function getScopeInfo() {
  const rawScope = self.registration?.scope || self.location.href;
  const scopeUrl = new URL(rawScope, self.location.href);
  const scopePath = scopeUrl.pathname.endsWith('/') ? scopeUrl.pathname : `${scopeUrl.pathname}/`;
  return { scopeUrl, scopePath };
}

function resolveScopeUrl(relativePath) {
  const { scopeUrl, scopePath } = getScopeInfo();
  const cleanRel = String(relativePath || '').replace(/^\/+/u, '');
  return new URL(`${scopePath}${cleanRel}`, scopeUrl.origin).href;
}

function getRelativePathInScope(requestUrl) {
  const { scopeUrl, scopePath } = getScopeInfo();
  if (requestUrl.origin !== scopeUrl.origin) {
    return null;
  }
  if (!requestUrl.pathname.startsWith(scopePath)) {
    return null;
  }
  return requestUrl.pathname.slice(scopePath.length);
}

function isDisallowedPrivateOrApiPath(relativePath) {
  if (!relativePath) return false;
  return /^(?:__\/|api\/|auth\/|admin\/|identitytoolkit|firestore|storage)/iu.test(relativePath);
}

function classifyAllowlistedAsset(requestUrl) {
  // Never cache URLs with query strings (tokens, dynamic params, cache busters)
  if (requestUrl.search) {
    return null;
  }

  const relativePath = getRelativePathInScope(requestUrl);
  if (relativePath === null || isDisallowedPrivateOrApiPath(relativePath)) {
    return null;
  }

  if (HASHED_ASSET_PATTERN.test(relativePath)) {
    return 'cache-first';
  }

  if (SCORE_LIBRARY_ASSET_PATTERN.test(relativePath)) {
    return 'stale-while-revalidate';
  }

  if (NETWORK_FIRST_STATIC_PATHS.has(relativePath)) {
    return 'network-first';
  }

  if (STATIC_ROOT_ALLOWLIST.has(relativePath)) {
    return 'cache-first';
  }

  return null;
}

function isCacheableStaticResponse(response) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return false;
  }
  const cacheControl = String(response.headers?.get?.('cache-control') || '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }
  return true;
}

async function trimCacheEntries(cache, maxEntries = MAX_ASSET_CACHE_ENTRIES) {
  if (typeof cache?.keys !== 'function') {
    return;
  }
  const keys = await cache.keys();
  if (keys.length <= maxEntries) {
    return;
  }
  const excess = keys.length - maxEntries;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
}

async function putInAssetCache(request, response) {
  if (!isCacheableStaticResponse(response)) {
    return;
  }
  const cache = await caches.open(ASSET_CACHE);
  await cache.put(request, response.clone());
  await trimCacheEntries(cache, MAX_ASSET_CACHE_ENTRIES);
}

async function handleNavigationRequest(request) {
  const indexUrl = resolveScopeUrl('index.html');
  try {
    const networkResponse = await fetch(request);
    if (isCacheableStaticResponse(networkResponse)) {
      const contentType = String(networkResponse.headers?.get?.('content-type') || '').toLowerCase();
      if (!contentType || contentType.includes('text/html')) {
        const cache = await caches.open(SHELL_CACHE);
        await cache.put(indexUrl, networkResponse.clone()).catch(() => undefined);
      }
    }
    return networkResponse;
  } catch (error) {
    const cache = await caches.open(SHELL_CACHE);
    const cachedIndex = await cache.match(indexUrl);
    if (cachedIndex) {
      return cachedIndex;
    }
    throw error;
  }
}

async function handleCacheFirstAsset(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  const networkResponse = await fetch(request);
  await putInAssetCache(request, networkResponse).catch(() => undefined);
  return networkResponse;
}

async function handleNetworkFirstAsset(request) {
  const cache = await caches.open(ASSET_CACHE);
  try {
    const networkResponse = await fetch(request);
    await putInAssetCache(request, networkResponse).catch(() => undefined);
    return networkResponse;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) {
      return cached;
    }
    throw error;
  }
}

async function handleStaleWhileRevalidateAsset(request, event) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then(async (networkResponse) => {
      await putInAssetCache(request, networkResponse).catch(() => undefined);
      return networkResponse;
    });

  if (cached) {
    if (typeof event?.waitUntil === 'function') {
      event.waitUntil(networkPromise.catch(() => undefined));
    } else {
      networkPromise.catch(() => undefined);
    }
    return cached;
  }

  return networkPromise;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_RELATIVE_PATHS.map((rel) => resolveScopeUrl(rel))))
      .catch(() => undefined),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const allowedCaches = new Set([SHELL_CACHE, ASSET_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && !allowedCaches.has(key))
        .map((key) => caches.delete(key)),
    )),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') {
    return;
  }

  if (request.headers?.has?.('authorization')) {
    return;
  }

  let requestUrl;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return;
  }

  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  if (getRelativePathInScope(requestUrl) === null) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  const strategy = classifyAllowlistedAsset(requestUrl);
  if (!strategy) {
    // Non-allowlisted URLs bypass SW cache completely (never cache private/API/dynamic responses)
    return;
  }

  if (strategy === 'network-first') {
    event.respondWith(handleNetworkFirstAsset(request));
    return;
  }

  if (strategy === 'stale-while-revalidate') {
    event.respondWith(handleStaleWhileRevalidateAsset(request, event));
    return;
  }

  event.respondWith(handleCacheFirstAsset(request));
});
