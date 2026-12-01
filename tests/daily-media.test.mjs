import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDailyThumbnail, createDailyMediaPreference, DAILY_MEDIA_KEY, dailyThumbnailUrl } from '../daily-media.mjs';

const thumbnail = 'https://upload.wikimedia.org/wikipedia/commons/f/f0/Example.jpg?width=330&utm_source=feed&UTM_CONTENT=thumbnail';
const cleanThumbnail = 'https://upload.wikimedia.org/wikipedia/commons/f/f0/Example.jpg?width=330';

test('thumbnail URLs use approved media endpoints with attribution tracking removed', () => {
  assert.equal(dailyThumbnailUrl(thumbnail), cleanThumbnail);
  assert.equal(dailyThumbnailUrl('https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a.svg/330px-a.svg.png'), 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a.svg/330px-a.svg.png');
  for (const unsafe of [
    'https://upload.wikimedia.org.evil.example/wikipedia/image.jpg',
    'https://upload.wikimedia.org@evil.example/wikipedia/image.jpg',
    'https://name:password@thumb.wikimedia.org/wikipedia/image.jpg',
    'http://upload.wikimedia.org/wikipedia/image.jpg',
    'https://thumb.wikimedia.org:8090/wikipedia/image.jpg',
    'https://upload.wikimedia.org/elsewhere/image.jpg',
    'https://invalid.example/wikipedia/image.jpg',
    null,
  ]) assert.equal(dailyThumbnailUrl(unsafe), null, String(unsafe));
});

test('image requests are enabled explicitly and omit referrers before src is assigned', () => {
  const attributes = new Map([['src', 'https://old.example/a'], ['srcset', 'https://old.example/b']]);
  const image = {
    getAttribute: (key) => attributes.get(key) ?? null,
    removeAttribute: (key) => attributes.delete(key),
    setAttribute(key, value) {
      assert.equal(this.referrerPolicy, 'no-referrer');
      assert.equal(this.loading, 'lazy');
      attributes.set(key, value);
    },
  };
  assert.equal(applyDailyThumbnail(image, thumbnail, false), false);
  assert.equal(attributes.size, 0);
  assert.equal(image.hidden, true);
  assert.equal(applyDailyThumbnail(image, thumbnail, true), true);
  assert.equal(attributes.get('src'), cleanThumbnail);
  assert.equal(image.hidden, false);
  assert.equal(applyDailyThumbnail(image, 'https://invalid.example/image.jpg', true), false);
  assert.equal(attributes.size, 0);
});

test('image preference defaults off, persists opt-in, and reacts to the latest local storage data', () => {
  const values = new Map();
  const area = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const firstTab = createDailyMediaPreference({ storage: () => area });
  const secondTab = createDailyMediaPreference({ storage: () => area });
  assert.equal(firstTab.getEnabled(), false);
  assert.equal(firstTab.setEnabled(true), true);
  assert.equal(createDailyMediaPreference({ storage: () => area }).getEnabled(), true);
  assert.equal(secondTab.applyStorageEvent({ key: DAILY_MEDIA_KEY, storageArea: {} }), false);
  assert.equal(secondTab.applyStorageEvent({ key: DAILY_MEDIA_KEY, storageArea: area }), true);
  assert.equal(secondTab.getEnabled(), true);
  assert.equal(firstTab.setEnabled(false), true);
  assert.equal(secondTab.applyStorageEvent({ key: DAILY_MEDIA_KEY, newValue: 'true', storageArea: area }), true);
  assert.equal(secondTab.getEnabled(), false, 'a stale event must not re-enable remote images');
});

test('blocked storage starts off and permits a temporary explicitly enabled setting', () => {
  const preference = createDailyMediaPreference({ storage() { throw new Error('blocked'); } });
  assert.equal(preference.getEnabled(), false);
  assert.equal(preference.setEnabled(true), false);
  assert.equal(preference.getEnabled(), true);
  assert.equal(preference.setEnabled(false), false);
  assert.equal(preference.getEnabled(), false);
});
