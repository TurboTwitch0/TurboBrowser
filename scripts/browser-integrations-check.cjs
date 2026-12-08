/* Optional Chromium regression for the three bundled library integrations. */
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { extname, resolve, sep } = require('node:path');
const { chromium } = require('playwright');

const root = resolve(__dirname, '..');
const types = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json',
  '.mjs': 'application/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
};
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  const asset = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  const type = types[extname(asset)];
  try {
    if (!asset.startsWith(root + sep) || !type) throw new Error('Not an app asset');
    const contents = await readFile(asset);
    response.writeHead(200, { 'Content-Type': type }).end(contents);
  } catch {
    response.writeHead(404).end();
  }
});

const articleTitle = 'A quiet garden field guide';
const article = `<html><head><title>${articleTitle}</title></head><body>
<nav>Unrelated navigation menu</nav><article><h1>${articleTitle}</h1>
<p>A small garden can be a patient lesson in observing seasons. Start with two pots, measure how much sunlight they receive, and return every morning to see which leaves have changed.</p>
<p>Record what you notice using a notebook and simple sketches. Think about how the soil feels, whether the air is hot or cool, and which insects share the space with each plant.</p>
<img src="https://outside.example/import-test.png"><iframe src="https://outside.example/frame"></iframe>
<figure class="https://outside.example/figure.jpg"><figcaption>A garden diagram</figcaption></figure>
</article></body></html>`;

async function importArticle(page) {
  const choose = page.getByRole('button', { name: 'Import article', exact: true });
  const file = page.locator('.reader-import input[type=file]');
  await choose.focus();
  await file.setInputFiles({ name: 'garden.html', mimeType: 'text/html', buffer: Buffer.from(article) });
  await page.getByRole('dialog', { name: articleTitle }).waitFor();
  const paragraphs = await page.locator('#reader-dialog .reader-content p').allTextContents();
  assert.ok(paragraphs.some(text => text.includes('patient lesson')));
  assert.ok(paragraphs.every(text => !text.includes('Unrelated navigation')));
  assert.equal(await page.locator('#reader-dialog img, #reader-dialog iframe').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await choose.evaluate(node => node === document.activeElement), true);
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = `http://127.0.0.1:${server.address().port}/`;
  const site = process.env.TURBO_TEST_URL || local;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 320, height: 625 }, reducedMotion: 'reduce' });
    const external = [];
    const errors = [];
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === new URL(site).origin) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(site);
    await page.waitForSelector('.catalog-card');
    await page.locator('#search-input').focus();
    await page.keyboard.press('Control+k');
    const menu = page.getByRole('dialog', { name: 'Quick launch' });
    const query = menu.locator('.command-menu-input');
    await query.fill('does-not-exist-qqzz');
    await menu.getByText('No matches. Try another search.').waitFor();
    await query.fill('radio garden');
    await menu.locator('[cmdk-item]').filter({ hasText: 'Radio Garden' }).waitFor();
    await query.press('Enter');
    await page.getByRole('dialog', { name: 'Radio Garden' }).waitFor();
    assert.equal(await menu.isVisible(), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#search-input').evaluate(node => node === document.activeElement), true);

    await page.getByRole('button', { name: 'Quick launch', exact: true }).click();
    await query.fill('GitHub');
    await menu.locator('[cmdk-item]').filter({ hasText: 'GitHub' }).first().waitFor();
    await query.press('Enter');
    await page.locator('#address-dialog[open]').waitFor();
    assert.equal(await page.locator('#visit-address').getAttribute('href'), 'https://github.com/');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    await importArticle(page);
    const entries = await page.evaluate(() => Object.values(localStorage).join('\n'));
    assert.ok(!entries.includes(articleTitle), 'imported article text stays in this tab only');
    assert.deepEqual(external, [], 'the features did not attempt an external request');
    await page.locator('.reader-import input[type=file]').setInputFiles({
      name: 'many-paragraphs.txt', mimeType: 'text/plain', buffer: Buffer.from('Line\n\n'.repeat(5001)),
    });
    await page.getByText('This file contains too many paragraphs. Choose a shorter text file.').waitFor();

    await page.getByText(/catalog, Reader.*are available offline/i).waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await page.reload();
    await page.locator('#search-input').focus();
    await page.keyboard.press('Control+k');
    await query.fill('excalidrw');
    await menu.locator('[cmdk-item]').filter({ hasText: 'Excalidraw' }).waitFor();
    await page.keyboard.press('Escape');
    await importArticle(page);
    assert.deepEqual(errors, []);
    console.log('Browser integrations passed: local indexed search, keyboard palette and shortcuts, inert Reader import, and offline use.');
  } finally { await browser?.close(); server.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
