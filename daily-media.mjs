export const DAILY_MEDIA_KEY = 'turbobrowser-show-daily-images';

const thumbnailHosts = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);

export function dailyThumbnailUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !thumbnailHosts.has(url.hostname) || url.port || url.username || url.password) return null;
    if (!url.pathname.startsWith('/wikipedia/')) return null;
    for (const key of new Set(url.searchParams.keys())) {
      if (/^utm_/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return null;
  }
}

export function createDailyMediaPreference({ storage = () => globalThis.localStorage } = {}) {
  let enabled = false;
  try { enabled = storage().getItem(DAILY_MEDIA_KEY) === 'true'; } catch { /* Opt in only with a stored or explicit choice. */ }

  return {
    getEnabled: () => enabled,
    setEnabled(value) {
      enabled = value === true;
      try {
        const area = storage();
        if (enabled) area.setItem(DAILY_MEDIA_KEY, 'true');
        else area.removeItem(DAILY_MEDIA_KEY);
        return true;
      } catch {
        return false;
      }
    },
    applyStorageEvent(event) {
      if (event?.key !== DAILY_MEDIA_KEY && event?.key !== null) return false;
      let nextEnabled;
      try {
        const area = storage();
        if (event.storageArea && event.storageArea !== area) return false;
        // Another tab may have changed the preference again while this event waited.
        nextEnabled = area.getItem(DAILY_MEDIA_KEY) === 'true';
      } catch {
        nextEnabled = false;
      }
      if (nextEnabled === enabled) return false;
      enabled = nextEnabled;
      return true;
    },
  };
}

/** Set the request policy before assigning any valid, explicitly enabled image source. */
export function applyDailyThumbnail(img, value, enabled) {
  const url = enabled === true ? dailyThumbnailUrl(value) : null;
  img.removeAttribute('srcset');
  img.hidden = !url;
  if (!url) {
    img.removeAttribute('src');
    return false;
  }
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  if (img.getAttribute('src') !== url) img.setAttribute('src', url);
  return true;
}
