/* Optional Chromium regression for the UI shown when saved links can't be read. */
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');
const site = process.env.TURBO_TEST_URL || 'http://127.0.0.1:8000/';
const damaged = {
  'turbobrowser-shortcuts': '{"unfinished":',
  'turbobrowser-site-bookmarks': '["cosmos"',
  'turbobrowser-saved': '{unreadable',
};

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });
    await context.addInitScript(values => {
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
    }, damaged);
    const page = await context.newPage();
    await page.goto(site);
    await page.locator('#shortcut-storage-status').getByText(/saved copy couldn’t be read/).waitFor();
    assert.equal(await page.locator('#shortcut-local-note').isVisible(), false);
    await page.locator('#add-shortcut').click();
    await page.locator('#shortcut-name').fill('Visit-only example');
    await page.locator('#shortcut-url').fill('https://example.org/');
    await page.locator('#shortcut-submit-label').click();
    await page.getByRole('link', { name: 'Visit-only example' }).waitFor();

    await page.locator('#catalog-saved').click();
    await page.locator('#catalog-storage-status').getByText(/Changes last for this visit/).waitFor();
    await page.locator('#catalog-saved').click();
    await page.locator('[data-save-site="cosmos"]').click();
    await page.locator('#catalog-saved').click();
    await page.locator('.catalog-card h3').getByText('Cosmos', { exact: true }).waitFor();

    await page.locator('#showcase-save').click();
    await page.locator('#saved-nav').click();
    await page.locator('#feed-notice').getByText(/kept it in place/).waitFor();
    await page.locator('.daily-card').first().waitFor();
    assert.equal(await page.locator('#backup-storage-status').isVisible(), true);
    const downloadReceived = page.waitForEvent('download');
    await page.locator('#export-collections').click();
    const download = await downloadReceived;
    const backup = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.ok(backup.shortcuts.some(item => item.name === 'Visit-only example'));
    assert.deepEqual(backup.sites, ['cosmos']);
    assert.equal(backup.saved.length, 1);
    assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(damaged)), damaged);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await context.close();

    const blocked = await browser.newContext({ serviceWorkers: 'block' });
    await blocked.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
    });
    const blockedPage = await blocked.newPage();
    await blockedPage.goto(site);
    await blockedPage.locator('#shortcut-storage-status').getByText(/Browser storage is unavailable/).waitFor();
    await blockedPage.locator('#catalog-saved').click();
    await blockedPage.locator('#catalog-storage-status').getByText(/Browser storage is unavailable/).waitFor();
    await blockedPage.locator('#saved-nav').click();
    await blockedPage.locator('#feed-notice').getByText(/Browser storage is unavailable/).waitFor();
    console.log('Collection recovery passed: visible visit-only notices, temporary edits and export, unchanged damaged data, and blocked storage.');
  } finally { await browser.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
