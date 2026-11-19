import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const swSource = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');

function createMockResponse(body, { status = 200, type = 'basic', headers = {} } = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]),
  );
  return {
    body,
    status,
    ok: status >= 200 && status < 300,
    type,
    headers: {
      get: (key) => normalizedHeaders.get(String(key).toLowerCase()) ?? null,
      has: (key) => normalizedHeaders.has(String(key).toLowerCase()),
    },
    clone() {
      return createMockResponse(body, { status, type, headers });
    },
  };
}

function createSwHarness({ scope = 'https://hina.example/', fetchImpl, initialCaches = {} } = {}) {
  const store = new Map();
  for (const [cacheName, entries] of Object.entries(initialCaches)) {
    store.set(cacheName, new Map(Object.entries(entries)));
  }

  const getOrCreateCache = (name) => {
    if (!store.has(name)) {
      store.set(name, new Map());
    }
    const map = store.get(name);
    return {
      async addAll(urls) {
        for (const u of urls) {
          const res = await fetchImpl({ url: u, method: 'GET', mode: 'cors' });
          map.set(u, res.clone());
        }
      },
      async match(reqOrUrl) {
        const key = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
        return map.get(key) ?? undefined;
      },
      async put(reqOrUrl, response) {
        const key = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
        map.set(key, response);
      },
      async keys() {
        return Array.from(map.keys()).map((url) => ({ url }));
      },
      async delete(reqOrUrl) {
        const key = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
        return map.delete(key);
      },
    };
  };

  const listeners = new Map();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;

  const cachesApi = {
    async open(name) {
      return getOrCreateCache(name);
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name) {
      return store.delete(name);
    },
    async match() {
      throw new Error('Global caches.match() must not be used; open dedicated cache namespace instead.');
    },
  };

  const selfObj = {
    location: new URL(`${scope}sw.js`),
    registration: { scope },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    skipWaiting() {
      skipWaitingCalled = true;
    },
    clients: {
      claim() {
        clientsClaimCalled = true;
      },
    },
  };

  const sandbox = {
    self: selfObj,
    caches: cachesApi,
    fetch: fetchImpl,
    URL,
    console,
  };

  vm.runInNewContext(swSource, sandbox, { filename: 'public/sw.js' });

  async function dispatchLifecycle(type) {
    const handler = listeners.get(type);
    const promises = [];
    handler?.({ waitUntil: (p) => promises.push(p) });
    await Promise.all(promises);
  }

  async function dispatchFetch(url, { method = 'GET', mode = 'cors', headers = {} } = {}) {
    const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const request = {
      url,
      method,
      mode,
      headers: {
        get: (k) => headerMap.get(String(k).toLowerCase()) ?? null,
        has: (k) => headerMap.has(String(k).toLowerCase()),
      },
    };
    let responded = false;
    let responsePromise = null;
    const waitUntilPromises = [];
    listeners.get('fetch')?.({
      request,
      waitUntil(p) {
        waitUntilPromises.push(Promise.resolve(p));
      },
      respondWith(p) {
        responded = true;
        responsePromise = Promise.resolve(p);
      },
    });
    return {
      intercepted: responded,
      response: responded ? await responsePromise : null,
      waitUntilDone: () => Promise.all(waitUntilPromises),
    };
  }

  return {
    store,
    dispatchLifecycle,
    dispatchFetch,
    wasSkipWaitingCalled: () => skipWaitingCalled,
    wasClientsClaimCalled: () => clientsClaimCalled,
  };
}

test('SW install precaches shell under both Firebase Hosting (/) and GitHub Pages (/-_hina/) scopes and cleans only old SW caches on activate', async () => {
  for (const scope of ['https://hina.web.app/', 'https://heavenlyshogun.github.io/-_hina/']) {
    const fetchedUrls = [];
    const harness = createSwHarness({
      scope,
      initialCaches: {
        'hina-pwa-shell-v1': { [`${scope}index.html`]: createMockResponse('old-html') },
        'hina-pwa-assets-v1': { [`${scope}assets/old.js`]: createMockResponse('old-js') },
        'universe-score-cache': { '/__universe-score-cache__/scores/a.json': createMockResponse('{}') },
        'hina-audio-samples-v1': { 'sample': createMockResponse('bin') },
      },
      fetchImpl: async (req) => {
        fetchedUrls.push(req.url);
        return createMockResponse(`body:${req.url}`, { headers: { 'content-type': 'text/html' } });
      },
    });

    await harness.dispatchLifecycle('install');
    await harness.dispatchLifecycle('activate');

    assert.equal(harness.wasSkipWaitingCalled(), true);
    assert.equal(harness.wasClientsClaimCalled(), true);
    assert.deepEqual(fetchedUrls, [
      `${scope}index.html`,
      `${scope}favicon.svg`,
      `${scope}manifest.json`,
    ]);

    // Old hina-pwa-*-v1 caches must be evicted; app-managed caches must survive untouched!
    assert.equal(harness.store.has('hina-pwa-shell-v1'), false);
    assert.equal(harness.store.has('hina-pwa-assets-v1'), false);
    assert.equal(harness.store.has('hina-pwa-shell-v3'), true);
    assert.equal(harness.store.has('universe-score-cache'), true);
    assert.equal(harness.store.has('hina-audio-samples-v1'), true);
  }
});

test('SW uses Network First for navigation (never stuck on stale index.html) and falls back offline', async () => {
  const scope = 'https://heavenlyshogun.github.io/-_hina/';
  let online = true;
  let version = 1;

  const harness = createSwHarness({
    scope,
    fetchImpl: async () => {
      if (!online) {
        throw new Error('Offline');
      }
      return createMockResponse(`<html>v${version}</html>`, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    },
  });

  await harness.dispatchLifecycle('install');
  assert.equal(harness.store.get('hina-pwa-shell-v3').get(`${scope}index.html`).body, '<html>v1</html>');

  // New deploy v2 -> navigation MUST return fresh v2 from network and update shell cache!
  version = 2;
  const navOnline = await harness.dispatchFetch(`${scope}`, { mode: 'navigate' });
  assert.equal(navOnline.intercepted, true);
  assert.equal(navOnline.response.body, '<html>v2</html>');
  assert.equal(harness.store.get('hina-pwa-shell-v3').get(`${scope}index.html`).body, '<html>v2</html>');

  // Offline navigation falls back cleanly to latest cached v2 index.html
  online = false;
  const navOffline = await harness.dispatchFetch(`${scope}some-route`, { mode: 'navigate' });
  assert.equal(navOffline.intercepted, true);
  assert.equal(navOffline.response.body, '<html>v2</html>');
});

test('SW caches allowlisted hashed assets with entry cap and NEVER caches private, API, query, auth, or cross-origin requests', async () => {
  const scope = 'https://hina.web.app/';
  let networkCount = 0;

  const harness = createSwHarness({
    scope,
    fetchImpl: async (req) => {
      networkCount += 1;
      return createMockResponse(`asset:${req.url}:${networkCount}`);
    },
  });

  // 1. Non-allowlisted / sensitive requests MUST bypass SW completely
  const bypassCases = [
    { url: 'https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents/x' },
    { url: 'https://firebasestorage.googleapis.com/v0/b/proj/o/private.json' },
    { url: `${scope}api/user/profile` },
    { url: `${scope}__/auth/handler` },
    { url: `${scope}assets/app-123.js?token=secret` },
    { url: `${scope}unknown/private-score.json` },
    { url: `${scope}assets/app-123.js`, headers: { Authorization: 'Bearer secret-jwt' } },
    { url: `${scope}assets/app-123.js`, method: 'POST' },
  ];

  for (const testCase of bypassCases) {
    const res = await harness.dispatchFetch(testCase.url, testCase);
    assert.equal(res.intercepted, false, `Expected SW NOT to intercept ${testCase.url}`);
  }
  assert.equal(harness.store.has('hina-pwa-assets-v3'), false);

  // 2. Allowlisted hashed asset and PNG icon use Cache First
  const assetUrl = `${scope}assets/index-ABC123.js`;
  const firstFetch = await harness.dispatchFetch(assetUrl);
  assert.equal(firstFetch.intercepted, true);
  assert.equal(networkCount, 1);

  const secondFetch = await harness.dispatchFetch(assetUrl);
  assert.equal(secondFetch.intercepted, true);
  assert.equal(networkCount, 1, 'Second request for hashed asset must serve from ASSET_CACHE');

  const pngIconFetch = await harness.dispatchFetch(`${scope}pwa-192x192.png`);
  assert.equal(pngIconFetch.intercepted, true);

  // 3. Built-in score library JSON uses Stale-While-Revalidate
  const scoreUrl = `${scope}score-library/slim-json/lemon-slim.json`;
  const firstScore = await harness.dispatchFetch(scoreUrl);
  assert.equal(firstScore.intercepted, true);
  const firstBody = firstScore.response.body;

  const secondScore = await harness.dispatchFetch(scoreUrl);
  assert.equal(secondScore.intercepted, true);
  assert.equal(secondScore.response.body, firstBody, 'SWR should return cached response immediately');
  await secondScore.waitUntilDone();

  const thirdScore = await harness.dispatchFetch(scoreUrl);
  assert.notEqual(thirdScore.response.body, firstBody, 'Background revalidation should refresh cached score');
  await thirdScore.waitUntilDone();

  // 4. Asset cache enforces bounded entry cap (<= 80)
  for (let i = 0; i < 90; i += 1) {
    await harness.dispatchFetch(`${scope}assets/chunk-${i}.js`);
  }
  assert.ok(
    harness.store.get('hina-pwa-assets-v3').size <= 80,
    `Expected ASSET_CACHE size <= 80, got ${harness.store.get('hina-pwa-assets-v3').size}`,
  );
});
