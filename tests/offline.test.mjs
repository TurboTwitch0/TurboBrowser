import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const origin = 'https://turbobrowser.example';
const scope = new URL('/TurboBrowser/', origin);
const url = path => new URL(path, scope).href;
const picksPath = 'daily-content.json';
const jsonResponse = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

function createHost() {
  const listeners = new Map();
  const stores = new Map();
  const requests = [];
  let fetcher = request => request.url === url(picksPath)
    ? jsonResponse({ items: [{ title: 'A cached pick' }] })
    : new Response(`Installed ${request.url}`);
  const fetch = async request => {
    requests.push(request);
    return fetcher(request);
  };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        async addAll(input) {
          const results = await Promise.all(input.map(async request => {
            const response = await fetch(request);
            if (!response.ok) throw new Error('Could not download an app file');
            return [request.url, response];
          }));
          for (const [address, response] of results) entries.set(address, response);
        },
        async put(address, response) { entries.set(address, response.clone()); },
        async match(address) { return entries.get(address)?.clone(); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  const self = {
    registration: { scope: scope.href },
    clients: { async claim() {} },
    addEventListener(type, callback) { listeners.set(type, callback); },
  };
  return {
    world: { self, URL, Request, Response, Headers, AbortController, fetch, caches, setTimeout, clearTimeout },
    requests,
    stores,
    setFetcher(callback) { fetcher = callback; },
    dispatch(type, fields = {}) {
      let response;
      const capture = pending => { response = pending; };
      listeners.get(type)({ ...fields, waitUntil: capture, respondWith: capture });
      return response;
    },
    request(path, mode = 'cors', method = 'GET', headers = new Headers()) {
      return this.dispatch('fetch', { request: { url: url(path), mode, method, headers } });
    },
  };
}

test('offline worker keeps a private, complete app snapshot and last valid daily feed', async () => {
  const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  const host = createHost();
  vm.runInNewContext(source, host.world);
  await host.dispatch('install');
  await host.dispatch('activate');
  const snapshot = [...host.stores.values()].find(entries => entries.has(url('index.html')));
  for (const asset of ['app.js', 'catalog.mjs', 'reader-content.mjs', 'offline.mjs', 'styles.css', 'manifest.webmanifest']) {
    assert.ok(snapshot.has(url(asset)), `${asset} is available with the offline entry point`);
  }
  const readAsset = address => readFile(new URL(address.slice(scope.href.length), new URL('../', import.meta.url)), 'utf8');
  const html = await readAsset(url('index.html'));
  for (const [, asset] of html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"]+)"/gi)) {
    const address = url(asset);
    if (address.startsWith(scope.href)) assert.ok(snapshot.has(address), `HTML resource ${asset} is precached`);
  }
  for (const address of [...snapshot.keys()].filter(asset => /\.m?js$/.test(asset))) {
    const module = await readAsset(address);
    for (const [, dependency] of module.matchAll(/^import\s+(?:.+?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
      assert.ok(snapshot.has(new URL(dependency, address).href), `${dependency} imported by ${address} is precached`);
    }
  }
  assert.ok(host.requests.every(request => request.credentials === 'omit'));

  for (const path of ['https://outside.example/cover.png', '/other-app/catalog.mjs', 'catalog.mjs?q=private', '?q=private', 'bookmarks.json']) {
    assert.equal(host.request(path), undefined, `${path} is outside the offline allowlist`);
  }
  assert.equal(host.request('index.html?q=private', 'navigate'), undefined);
  assert.equal(host.request('catalog.mjs', 'cors', 'POST'), undefined);
  assert.equal(host.request('daily-content.json', 'cors', 'GET', new Headers({ range: 'bytes=0-8' })), undefined);

  host.setFetcher(request => request.url === url(picksPath)
    ? jsonResponse({ items: [{ title: 'A newer pick' }] })
    : new Response('Latest online page'));
  assert.equal(await (await host.request('./', 'navigate')).text(), 'Latest online page');
  assert.equal((await (await host.request(picksPath)).json()).items[0].title, 'A newer pick');
  host.setFetcher(() => new Response('<p>Unexpected server page</p>', { headers: { 'content-type': 'text/html' } }));
  assert.equal((await (await host.request(picksPath)).json()).items[0].title, 'A newer pick');

  host.setFetcher(() => { throw new TypeError('Offline'); });
  assert.equal(await (await host.request('./', 'navigate')).text(), `Installed ${url('index.html')}`);
  assert.equal(await (await host.request('reader-content.mjs')).text(), `Installed ${url('reader-content.mjs')}`);
  assert.equal((await (await host.request(picksPath)).json()).items[0].title, 'A newer pick');

  const replies = [];
  const requestStatus = () => host.dispatch('message', {
    data: { type: 'turbobrowser-offline-status' }, ports: [{ postMessage: value => replies.push(value) }],
  });
  await requestStatus();
  assert.equal(replies[0].ready, true);
  assert.equal(replies[0].picks, true);
  snapshot.delete(url('app.js'));
  await requestStatus();
  assert.equal(replies[1].ready, false, 'the worker only reports ready for a complete shell');
});

test('the daily feed identifies cached fallback and leaves successful retries unmarked', async () => {
  const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  const marker = 'X-TurboBrowser-Feed-Source';
  const host = createHost();
  vm.runInNewContext(source, host.world);

  const offline = () => { throw new TypeError('Offline'); };
  host.setFetcher(offline);
  const unavailable = await host.request(picksPath);
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.headers.get(marker), null);

  host.setFetcher(() => jsonResponse({ items: [{ title: 'Initial pick' }] }));
  const initial = await host.request(picksPath);
  assert.equal(initial.headers.get(marker), null);
  assert.equal((await initial.json()).items[0].title, 'Initial pick');

  host.setFetcher(offline);
  const fallback = await host.request(picksPath);
  assert.equal(fallback.ok, true);
  assert.equal(fallback.headers.get(marker), 'cache');
  assert.equal((await fallback.json()).items[0].title, 'Initial pick');

  host.setFetcher(() => jsonResponse({ items: [{ title: 'Refreshed pick' }] }));
  const refreshed = await host.request(picksPath);
  assert.equal(refreshed.headers.get(marker), null);
  assert.equal((await refreshed.json()).items[0].title, 'Refreshed pick');

  host.setFetcher(() => new Response('Service unavailable', { status: 503 }));
  const refreshedFallback = await host.request(picksPath);
  assert.equal(refreshedFallback.headers.get(marker), 'cache');
  assert.equal((await refreshedFallback.json()).items[0].title, 'Refreshed pick');
});
