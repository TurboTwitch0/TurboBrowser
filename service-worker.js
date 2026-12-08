/* TurboBrowser's offline copy contains public site files only. */
const scope = new URL(self.registration.scope);
const cachePrefix = `turbobrowser:${scope.pathname}:`;
// Change this revision when the app shell changes so older tabs retain their full prior copy.
const shellCache = `${cachePrefix}shell-v7`;
const feedCache = `${cachePrefix}public-feed-v1`;
const assetPaths = [
  'index.html',
  'styles.css', 'brand.css', 'showcase.css', 'catalog.css', 'reader.css', 'command-menu.css',
  'app.js', 'browser-core.mjs', 'catalog.mjs', 'catalog-order.mjs', 'catalog-search.mjs', 'catalog-view.mjs',
  'collection-backup.mjs', 'collection-store.mjs', 'daily-media.mjs',
  'reader-content.mjs', 'reader-import.mjs', 'reader-library.mjs', 'reader.mjs', 'related-sites.mjs', 'showcase.mjs', 'offline.mjs',
  'vendor/command-menu.mjs', 'vendor/orama.mjs', 'vendor/readability.mjs',
  'manifest.webmanifest', 'favicon.svg', 'brand/icon-orange-512.svg',
];
const shellURLs = new Set(assetPaths.map(path => new URL(path, scope).href));
const indexURL = new URL('index.html', scope).href;
const picksURL = new URL('daily-content.json', scope).href;
const shellFallbackDelay = 2500;

function publicRequest(url, signal) {
  return new Request(url, { credentials: 'omit', cache: 'reload', redirect: 'error', referrerPolicy: 'no-referrer', signal });
}

async function cached(cache, url) {
  try {
    return await (await caches.open(cache)).match(url);
  } catch {
    return undefined;
  }
}

async function latestPicks() {
  let networkResponse;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    networkResponse = await fetch(publicRequest(picksURL, controller.signal));
    if (networkResponse.ok && networkResponse.headers.get('content-type')?.includes('application/json')) {
      const feed = await networkResponse.clone().json();
      if (Array.isArray(feed.items) && feed.items.length) {
        try {
          await (await caches.open(feedCache)).put(picksURL, networkResponse.clone());
        } catch {
          // Browsing online still works if browser storage is full or disabled.
        }
        return networkResponse;
      }
    }
  } catch {
    // Use the last complete published feed when the network is unavailable.
  } finally {
    clearTimeout(timer);
  }
  const saved = await cached(feedCache, picksURL);
  if (!saved) return networkResponse || Response.error();

  const headers = new Headers(saved.headers);
  // The cached response body is already decoded.
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.set('X-TurboBrowser-Feed-Source', 'cache');
  return new Response(saved.body, { status: saved.status, statusText: saved.statusText, headers });
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Cache.addAll writes the full set together or fails. Don't activate an incomplete shell.
    const shell = await caches.open(shellCache);
    await shell.addAll([...shellURLs].map(url => publicRequest(url)));
    await latestPicks();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const oldCaches = (await caches.keys()).filter(name => name.startsWith(`${cachePrefix}shell-`) && name !== shellCache);
    await Promise.all(oldCaches.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, offlineURL) {
  const caller = request.signal;
  if (caller?.aborted) return Response.error();

  const controller = new AbortController();
  let snapshot;
  const readSnapshot = () => snapshot ??= cached(shellCache, offlineURL);
  let timer;
  let cancel;

  async function fromNetwork() {
    let serverError;
    try {
      const response = await fetch(request, { signal: controller.signal });
      if (response.type !== 'error' && response.status < 500) {
        // These are small, allowlisted static files. Read a clone so a server that
        // sends headers and then stalls can't displace the installed copy.
        await response.clone().arrayBuffer();
        return response;
      }
      serverError = response;
    } catch {
      // A failed connection or body can still be replaced by the offline copy.
    }
    return (await readSnapshot()) || serverError || Response.error();
  }

  const whenCancelled = new Promise(resolve => {
    cancel = () => {
      resolve(Response.error());
      controller.abort(caller.reason);
    };
    caller?.addEventListener('abort', cancel, { once: true });
  });
  const whenSlow = new Promise(resolve => {
    timer = setTimeout(async () => {
      const offline = await readSnapshot();
      if (!offline || caller?.aborted) return;
      resolve(offline);
      controller.abort();
    }, shellFallbackDelay);
  });

  try {
    return await Promise.race([fromNetwork(), whenSlow, whenCancelled]);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', cancel);
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const requested = new URL(request.url);
  if (requested.origin !== scope.origin || requested.search || requested.hash) return;
  if (request.mode === 'navigate') {
    if (requested.href === scope.href || requested.href === indexURL) {
      event.respondWith(networkFirst(request, indexURL));
    }
    return;
  }
  if (requested.href === picksURL) {
    event.respondWith(latestPicks());
  } else if (shellURLs.has(requested.href) && requested.href !== indexURL) {
    event.respondWith(networkFirst(request, requested.href));
  }
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'turbobrowser-offline-status' || !event.ports[0]) return;
  event.waitUntil((async () => {
    const files = await Promise.all([...shellURLs].map(url => cached(shellCache, url)));
    const picks = await cached(feedCache, picksURL);
    event.ports[0].postMessage({ ready: files.every(Boolean), picks: Boolean(picks) });
  })());
});
