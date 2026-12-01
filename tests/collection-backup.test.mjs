import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollectionStore } from '../collection-store.mjs';
import {
  MAX_COLLECTION_BACKUP_BYTES,
  mergeSavedArticles,
  mergeShortcuts,
  mergeSiteBookmarks,
  normalizeSiteBookmarks,
  parseCollectionBackup,
  serializeCollectionBackup,
} from '../collection-backup.mjs';

const shortcut = (name, url = 'https://example.org/') => ({ name, url });
const article = (title, url = 'https://example.org/guide') => ({
  title, url, kind: 'Guide', description: 'Learn something new.', thumbnail: null,
});
const file = (shortcuts, saved) => JSON.stringify({ app: 'turbobrowser', version: 1, shortcuts, saved });

test('a collection backup round-trips the saved links and ignores unrelated fields', () => {
  const shortcuts = [shortcut('Wikipedia', 'https://www.wikipedia.org/')];
  const saved = [{ ...article('A guide'), thumbnail: 'https://images.example.org/guide.png' }];
  const text = serializeCollectionBackup({ shortcuts, saved, query: 'Private search' });
  assert.deepEqual(JSON.parse(text), { app: 'turbobrowser', version: 1, shortcuts, saved });
  assert.deepEqual(parseCollectionBackup(`\ufeff${text}`), { shortcuts, saved, sites: [], invalid: 0 });
  assert.deepEqual(parseCollectionBackup(serializeCollectionBackup()), { shortcuts: [], saved: [], sites: [], invalid: 0 });
});

test('catalog bookmarks store only ordered, unique known IDs and add an optional backup field', () => {
  const raw = ['nealfun', 'cosmos', 'nealfun', 'unknown', null, { id: 'arena' }, 'https://www.are.na/'];
  assert.deepEqual(normalizeSiteBookmarks(raw), ['nealfun', 'cosmos']);
  assert.deepEqual(normalizeSiteBookmarks(null), []);
  assert.deepEqual(JSON.parse(serializeCollectionBackup({ sites: raw })).sites, ['nealfun', 'cosmos']);
  assert.deepEqual(JSON.parse(serializeCollectionBackup({ sites: [] })).sites, []);
  assert.deepEqual(parseCollectionBackup(JSON.stringify({ ...JSON.parse(file([], [])), sites: raw })), {
    shortcuts: [], saved: [], sites: ['nealfun', 'cosmos'], invalid: 4,
  });
});

test('merging site bookmarks leaves existing order and appends new catalog IDs', () => {
  const latest = ['wikipedia', 'cosmos'];
  const result = mergeSiteBookmarks(latest, ['cosmos', 'arena', 'nealfun', 'arena', 'unknown']);
  assert.deepEqual(latest, ['wikipedia', 'cosmos']);
  assert.deepEqual(result, { items: ['wikipedia', 'cosmos', 'arena', 'nealfun'], added: 2, duplicates: 2, overflow: 0 });
});

test('import skips unsupported schemes, credentials and malformed entries', () => {
  const data = file([
    shortcut('  Safe  ', 'HTTPS://example.org:443'),
    shortcut('Script', 'javascript:alert(1)'),
    shortcut('Credentials', 'http://user:password@example.org/'),
    shortcut('Local file', 'file:///private.txt'),
    { url: 'https://example.org/unnamed' },
  ], [
    { ...article('A_good_title'), thumbnail: 'https://user:password@images.example.org/guide.png' },
    article('Bad scheme', 'data:text/html,test'),
    article('Credentials', 'https://secret@example.org/'),
    article('___'),
    null,
  ]);
  const result = parseCollectionBackup(data);
  assert.deepEqual(result.shortcuts, [shortcut('Safe')]);
  assert.deepEqual(result.saved, [article('A good title')]);
  assert.equal(result.invalid, 8);
});

test('merge preserves existing entries, removes incoming duplicates, and respects capacity', () => {
  const kept = shortcut('Keep my label');
  const latest = [kept, ...Array.from({ length: 6 }, (_, index) => shortcut(`Shortcut ${index}`, `https://example.com/${index}`))];
  const result = mergeShortcuts(latest, [
    shortcut('Different label', 'https://example.org'),
    shortcut('Add this', 'https://example.org/extra'),
    shortcut('Duplicate link', 'https://example.org/extra'),
    shortcut('No room', 'https://example.org/other'),
  ]);
  assert.equal(latest.length, 7);
  assert.deepEqual(result, { items: [...latest, shortcut('Add this', 'https://example.org/extra')], added: 1, duplicates: 2, overflow: 1 });

  const existingReads = Array.from({ length: 99 }, (_, index) => article(`Saved article ${index}`, `https://example.org/${index}`));
  const merged = mergeSavedArticles(existingReads, [article('Overwrite?', 'https://example.org/0'), article('Added'), article('Another', 'https://example.org/another')]);
  assert.equal(merged.items.length, 100);
  assert.equal(merged.items[0].title, 'Saved article 0');
  assert.equal(merged.items[99].title, 'Added');
  assert.equal(merged.duplicates, 1);
  assert.equal(merged.overflow, 1);
});

test('import validates format and caps data by UTF-8 file size', () => {
  assert.throws(() => parseCollectionBackup('not json'), /not valid JSON/);
  const unsupported = [
    null,
    {},
    { app: 'turbobrowser', version: 1, shortcuts: [], saved: 'catalog-id' },
    { app: 'turbobrowser', version: 1, shortcuts: [], saved: [], sites: 'catalog-id' },
    { app: 'turbobrowser', version: 1, saved: ['catalog-id'] },
    { app: 'turbobrowser', version: 2, shortcuts: [], saved: [] },
  ];
  for (const data of unsupported) {
    assert.throws(() => parseCollectionBackup(JSON.stringify(data)), /not a supported/);
  }
  assert.throws(() => parseCollectionBackup('é'.repeat(MAX_COLLECTION_BACKUP_BYTES / 2 + 1)), /512 KB/);
  assert.throws(() => serializeCollectionBackup({ shortcuts: [shortcut('Long link', `https://example.org/${'a'.repeat(MAX_COLLECTION_BACKUP_BYTES)}`)] }), /larger than 512 KB/);
});

test('import merges with the latest collection through the store update callback', async () => {
  const key = 'items';
  const data = new Map([[key, JSON.stringify([shortcut('Before import')])]]);
  const storage = { getItem: (name) => data.get(name), setItem: (name, value) => data.set(name, value) };
  const store = createCollectionStore({ key, normalize: (value) => value || [], storage: () => storage });
  store.read();
  const backup = parseCollectionBackup(file([shortcut('Conflict on latest URL'), shortcut('New', 'https://new.example.org/')], []));
  data.set(key, JSON.stringify([shortcut('Latest from another tab')]));
  const outcome = await store.update((latest) => mergeShortcuts(latest, backup.shortcuts));
  assert.equal(outcome.added, 1);
  assert.equal(outcome.duplicates, 1);
  assert.deepEqual(outcome.items, [shortcut('Latest from another tab'), shortcut('New', 'https://new.example.org/')]);
});
