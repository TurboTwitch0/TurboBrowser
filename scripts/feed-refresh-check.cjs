/* Focused Chromium regression using a disposable local feed and service worker. */
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { extname, resolve, sep } = require('node:path');
const { chromium } = require('playwright');

const root = resolve(__dirname, '..');
const types = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'application/javascript',
  '.mjs': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
};
const savedDate = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const freshDate = new Date().toISOString();
let feed = { title: 'Saved fixture article', updatedAt: savedDate };
let outageRequests = 0;
let stalledPageRequests = 0;
let stallPage = false;

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (stallPage && path === '/') {
    stalledPageRequests++;
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.flushHeaders();
    return;
  }
  if (path === '/daily-content.json') {
    if (!feed) {
      outageRequests++;
      response.destroy();
      return;
    }
    const article = { title: feed.title, url: 'https://en.wikipedia.org/wiki/Example' };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ items: [article], updatedAt: feed.updatedAt }));
    return;
  }
  const asset = resolve(root, '.' + (path === '/' ? '/index.html' : path));
  const type = types[extname(asset)];
  try {
    if (!asset.startsWith(root + sep) || !type) throw new Error('Not a fixture asset');
    const contents = await readFile(asset);
    response.writeHead(200, { 'Content-Type': type });
    response.end(contents);
  } catch {
    response.writeHead(404).end();
  }
});

async function waitForTitle(page, title) {
  await page.waitForFunction(value => document.querySelector('#showcase-title').textContent === value, title);
}

async function refresh(page) {
  const button = page.locator('#refresh-feed');
  await button.click();
  await button.getByText('Refresh', { exact: true }).waitFor();
  assert.equal(await button.isEnabled(), true, 'Refresh is available after the request settles');
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}/`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
    const savedContext = await browser.newContext();
    const page = await savedContext.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(address);
    await waitForTitle(page, 'Saved fixture article');
    await page.getByText(/last saved daily picks.*are available offline/).waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const savedTimestamp = await page.locator('#daily-date').getAttribute('title');

    stallPage = true;
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 9000 });
    assert.ok(stalledPageRequests > 0, 'the origin started a page response and then stalled');
    await page.waitForSelector('.catalog-card');
    await waitForTitle(page, 'Saved fixture article');
    stallPage = false;

    feed = null;
    await page.reload();
    await waitForTitle(page, 'Saved fixture article');
    assert.equal(await page.locator('#feed-notice').isVisible(), false, 'an initial cached load keeps its existing behavior');

    const failuresBefore = outageRequests;
    await refresh(page);
    assert.ok(outageRequests > failuresBefore, 'Refresh attempted the failed network request');
    assert.equal(await page.locator('#showcase-title').textContent(), 'Saved fixture article', 'cached articles stay visible');
    assert.equal(await page.locator('#daily-date').getAttribute('title'), savedTimestamp, 'cached picks keep their original timestamp');
    assert.equal(await page.locator('#feed-notice').isVisible(), true, 'failed explicit refresh must visibly identify the saved picks');
    assert.match(await page.locator('#feed-notice').textContent(), /Couldn[’']t refresh.*saved picks/i);

    feed = { title: 'New fixture article', updatedAt: freshDate };
    await refresh(page);
    await waitForTitle(page, 'New fixture article');
    assert.equal(await page.locator('#feed-notice').isVisible(), false, 'a successful retry clears the saved-picks notice');
    assert.notEqual(await page.locator('#daily-date').getAttribute('title'), savedTimestamp);

    feed = { title: 'Older fixture article', updatedAt: new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString() };
    await refresh(page);
    await waitForTitle(page, 'Older fixture article');
    assert.match(await page.locator('#feed-notice').textContent(), /^Showing the last available picks.*daily update may be delayed/i);
    feed = null;
    await refresh(page);
    assert.match(await page.locator('#feed-notice').textContent(), /saved picks.*daily update may be delayed/i);
    await savedContext.close();

    feed = null;
    const emptyContext = await browser.newContext();
    const emptyPage = await emptyContext.newPage();
    emptyPage.setDefaultTimeout(12000);
    await emptyPage.goto(address);
    await emptyPage.getByText('Fresh picks couldn’t load.', { exact: false }).waitFor();
    await emptyPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await refresh(emptyPage);
    assert.equal(await emptyPage.getByText('Fresh picks couldn’t load.', { exact: false }).isVisible(), true);
    assert.equal(await emptyPage.locator('#feed-notice').isVisible(), false, 'no-cache failure does not claim to show saved picks');
    feed = { title: 'Recovered fixture article', updatedAt: freshDate };
    await emptyPage.getByRole('button', { name: 'Try again', exact: true }).click();
    await waitForTitle(emptyPage, 'Recovered fixture article');
    assert.equal(await emptyPage.locator('#refresh-feed').isEnabled(), true);
    assert.equal(await emptyPage.locator('#feed-notice').isVisible(), false);
    console.log('Offline recovery passed: stalled page fallback, cached initial load, failed refresh with and without cache, and successful retries.');
  } finally {
    await browser?.close();
    server.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
