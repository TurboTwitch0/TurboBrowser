import { normalizeArticle, normalizeShortcuts } from './browser-core.mjs';
import { catalog } from './catalog.mjs';

export const MAX_COLLECTION_BACKUP_BYTES = 512 * 1024;
const MAX_SHORTCUTS = 8;
const MAX_SAVED_ARTICLES = 100;
const catalogIds = new Set(catalog.map((site) => site.id));

function normalizeShortcut(item) {
  return normalizeShortcuts([item])[0] ?? null;
}

function normalizeSavedArticle(item) {
  const article = normalizeArticle(item);
  return article?.title ? article : null;
}

function exceedsBackupSize(text) {
  return text.length > MAX_COLLECTION_BACKUP_BYTES || new TextEncoder().encode(text).length > MAX_COLLECTION_BACKUP_BYTES;
}

function mergeCollection(latest, incoming, normalize, limit, keyFor = (item) => item.url) {
  const items = [...latest];
  const seen = new Set(latest.map(keyFor));
  let added = 0;
  let duplicates = 0;
  let overflow = 0;

  for (const entry of incoming) {
    const item = normalize(entry);
    if (!item) continue;
    const key = keyFor(item);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    if (items.length >= limit) {
      overflow++;
      continue;
    }
    items.push(item);
    added++;
  }

  return { items, added, duplicates, overflow };
}

export function mergeShortcuts(latest, incoming) {
  return mergeCollection(latest, incoming, normalizeShortcut, MAX_SHORTCUTS);
}

export function mergeSavedArticles(latest, incoming) {
  return mergeCollection(latest, incoming, normalizeSavedArticle, MAX_SAVED_ARTICLES);
}

export function normalizeSiteBookmarks(value) {
  return Array.isArray(value) ? [...new Set(value.filter((id) => catalogIds.has(id)))] : [];
}

export function mergeSiteBookmarks(latest, incoming) {
  return mergeCollection(normalizeSiteBookmarks(latest), incoming, (id) => catalogIds.has(id) ? id : null, catalogIds.size, (id) => id);
}

export function serializeCollectionBackup({ shortcuts = [], saved = [], sites } = {}) {
  const backup = {
    app: 'turbobrowser',
    version: 1,
    shortcuts: mergeShortcuts([], shortcuts).items,
    saved: mergeSavedArticles([], saved).items,
  };
  if (sites !== undefined) backup.sites = normalizeSiteBookmarks(sites);
  const text = JSON.stringify(backup, null, 2);
  if (exceedsBackupSize(text)) throw new Error('This backup is larger than 512 KB. Remove unusually long links and try again.');
  return text;
}

export function parseCollectionBackup(text) {
  if (typeof text !== 'string') throw new Error('Choose a TurboBrowser backup file.');
  if (exceedsBackupSize(text)) throw new Error('Choose a backup file that is 512 KB or smaller.');
  let data;
  try { data = JSON.parse(text.replace(/^\ufeff/u, '')); }
  catch { throw new Error('This file is not valid JSON. Choose a TurboBrowser backup file.'); }

  if (data?.app !== 'turbobrowser' || data.version !== 1 || !Array.isArray(data.shortcuts) || !Array.isArray(data.saved)
      || (data.sites !== undefined && !Array.isArray(data.sites))) {
    throw new Error('This file is not a supported TurboBrowser collection backup.');
  }

  const shortcuts = data.shortcuts.map(normalizeShortcut).filter(Boolean);
  const saved = data.saved.map(normalizeSavedArticle).filter(Boolean);
  const siteEntries = data.sites ?? [];
  const validSites = siteEntries.filter((id) => catalogIds.has(id));
  const sites = [...new Set(validSites)];
  const invalid = data.shortcuts.length + data.saved.length + siteEntries.length - shortcuts.length - saved.length - validSites.length;
  return { shortcuts, saved, sites, invalid };
}
