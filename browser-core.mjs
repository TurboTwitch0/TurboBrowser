export const defaultShortcuts = [
  { name: 'Wikipedia', url: 'https://www.wikipedia.org/' },
  { name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/' },
  { name: 'GitHub', url: 'https://github.com/' },
  { name: 'Project Gutenberg', url: 'https://www.gutenberg.org/' },
];
export function normalizeUrl(value, allowBareHost = false) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let address = value.trim();
  const hostWithPort = /^(?:localhost|[a-z\d-]+(?:\.[a-z\d-]+)+|\[[a-f\d:]+\]):\d+(?:[/?#]|$)/i.test(address);
  if (allowBareHost && (hostWithPort || !/^[a-z][a-z\d+.-]*:/i.test(address))) address = `https://${address}`;
  if (!/^https?:\/\//i.test(address)) return null;
  try {
    const url = new URL(address);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}
const hostAddress = /^(?:localhost|[^\s./:@?#]+(?:\.[^\s./:@?#]+)+|\[[a-f\d:]+\])(?::\d+)?(?:[/?#]|$)/i;
const addressScheme = /^[a-z][a-z\d+.-]*:/i;
const subjectSearch = /^\p{L}[\p{L}\p{M}\p{N}-]*: +[\p{L}\p{N}"'“‘]/u;
const reservedAddressPrefix = /^(?:https?|localhost|ftp|ftps|sftp|ssh|smb|file|mailto|tel|sms|data|javascript|vbscript|blob|about|view-source|chrome|chrome-extension|moz-extension|resource|wss?|intent|magnet|ipfs|ipns|urn|webcal):/i;
const trackingParameter = /^(?:utm_[\w-]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|twclid|ttclid|yclid)$/i;

/** Distinguish a direct address from ordinary catalog search words. */
export function parseAddressInput(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (subjectSearch.test(text) && !reservedAddressPrefix.test(text)) return { kind: 'search' };
  if ((!hostAddress.test(text) && !addressScheme.test(text)) || /^\d+(?:\.\d+){1,2}$/.test(text)) return { kind: 'search' };
  if (/[\s\\\u0000-\u001f\u007f]/u.test(text)) return { kind: 'invalid' };
  const normalized = normalizeUrl(text, true);
  return normalized ? { kind: 'address', ...cleanDestination(normalized) } : { kind: 'invalid' };
}

/** Drop known campaign keys without rewriting the remaining query values. */
export function cleanDestination(address) {
  const normalized = normalizeUrl(address);
  if (!normalized) return null;
  const url = new URL(normalized);
  if (!url.search) return { url: url.href, removed: false };
  const fields = url.search.slice(1).split('&');
  const kept = fields.filter(field => {
    const key = field.split('=', 1)[0];
    try { return !trackingParameter.test(decodeURIComponent(key)); }
    catch { return true; }
  });
  const removed = kept.length !== fields.length;
  if (removed) url.search = kept.join('&');
  return { url: url.href, removed };
}

export function normalizeArticle(item) {
  if (!item || typeof item !== 'object') return null;
  const url = normalizeUrl(item.url);
  if (!url || typeof item.title !== 'string' || !item.title.trim()) return null;
  return { url, title: item.title.replaceAll('_', ' ').trim().slice(0, 200), kind: typeof item.kind === 'string' ? item.kind.slice(0, 60) : 'Wikipedia', description: typeof item.description === 'string' ? item.description.slice(0, 400) : '', thumbnail: normalizeUrl(typeof item.thumbnail === 'string' ? item.thumbnail : item.thumbnail?.source) };
}
export function normalizeShortcuts(items) {
  if (!Array.isArray(items)) return defaultShortcuts.map((item) => ({ ...item }));
  return items.flatMap((item) => {
    const url = normalizeUrl(item?.url);
    return url && typeof item?.name === 'string' && item.name.trim() ? [{ name: item.name.trim().slice(0, 32), url }] : [];
  }).slice(0, 8);
}
