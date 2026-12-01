import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAddressInput, cleanDestination, normalizeUrl, normalizeArticle, normalizeShortcuts } from '../browser-core.mjs';

test('the address field keeps ordinary phrases local and recognizes exact web addresses', () => {
  for (const query of ['radio garden', 'neal.fun games', 'café & tea', '3.14', '']) {
    assert.deepEqual(parseAddressInput(query), { kind: 'search' });
  }
  assert.deepEqual(parseAddressInput('example.com:8443/read?utm_source=feed&id=7#here'), {
    kind: 'address', url: 'https://example.com:8443/read?id=7#here', removed: true,
  });
  for (const bad of ['javascript:alert(1)', 'https://user:secret@example.com', 'https://', 'example.com/path?q=two words', 'https://example.com\\elsewhere']) {
    assert.deepEqual(parseAddressInput(bad), { kind: 'invalid' });
  }
});

test('subject labels with colons stay local while address prefixes keep their validation', () => {
  for (const query of ['design: typography', 'Visual design: typography', 'science: 3D printing', 'Culture: “public domain”']) {
    assert.deepEqual(parseAddressInput(query), { kind: 'search' }, query);
  }
  for (const address of [
    'javascript: alert(1)', 'data: text/plain,hello', 'file: local.txt', 'FTP: example.com',
    'mailto: address@example.com', 'HTTPS: example.com', 'http: //example.com', 'blob: hello',
    'about: blank', 'localhost: 8080', 'other-scheme:opaque', 'other-scheme: //example.com',
  ]) {
    assert.deepEqual(parseAddressInput(address), { kind: 'invalid' }, address);
  }
  assert.deepEqual(parseAddressInput('https://example.com'), {
    kind: 'address', url: 'https://example.com/', removed: false,
  });
});

test('cleaning a destination preserves significant encoding, fragments, and unknown keys', () => {
  assert.deepEqual(cleanDestination('https://example.com/a?q=a%20b&%75tm_campaign=test&x=3&fbclid=123#item'), {
    url: 'https://example.com/a?q=a%20b&x=3#item', removed: true,
  });
  assert.deepEqual(cleanDestination('https://example.com/?id=keep'), { url: 'https://example.com/?id=keep', removed: false });
  assert.equal(cleanDestination('https://user:pass@example.com/'), null);
});

test('URL normalization accepts explicit web addresses and optional bare hosts', () => {
  assert.equal(normalizeUrl(' https://example.com/a?q=1#next '), 'https://example.com/a?q=1#next');
  assert.equal(normalizeUrl('http://example.com'), 'http://example.com/');
  assert.equal(normalizeUrl('example.com/path'), null);
  assert.equal(normalizeUrl('example.com/path', true), 'https://example.com/path');
});

test('unsafe schemes, malformed URLs and embedded credentials are rejected', () => {
  for (const value of [null, undefined, 42, {}, '', ' ', 'not a domain', 'javascript:alert(1)', 'data:text/html,hello', 'file:///etc/passwd', 'mailto:hello@example.com', 'ftp://example.com', 'https://user:password@example.com', 'https://user@example.com', 'https://:password@example.com']) {
    assert.equal(normalizeUrl(value), null, String(value));
    assert.equal(normalizeUrl(value, true), null, `bare hosts enabled: ${String(value)}`);
  }
});

test('bare hosts with explicit ports work without reinterpreting URL schemes', () => {
  assert.equal(normalizeUrl('example.com:8443/path?q=1', true), 'https://example.com:8443/path?q=1');
  assert.equal(normalizeUrl('localhost:3000', true), 'https://localhost:3000/');
  assert.equal(normalizeUrl('[::1]:8080/path', true), 'https://[::1]:8080/path');
  assert.equal(normalizeUrl('http://localhost:3000/path', true), 'http://localhost:3000/path');
  assert.equal(normalizeUrl('example.com:8443/path'), null);
  for (const value of ['javascript:123', 'data:123', 'file:443', 'mailto:123', 'http:80', 'example.com:70000', 'user:123@example.com']) {
    assert.equal(normalizeUrl(value, true), null, value);
  }
});

test('article normalization makes feed and saved entries readable and bounds optional fields', () => {
  const result = normalizeArticle({
    title: '  A_readable_title  ', url: 'https://en.wikipedia.org/wiki/A_readable_title',
    kind: 'K'.repeat(100), description: 'D'.repeat(500), thumbnail: { source: 'https://upload.wikimedia.org/example.jpg' },
  });
  assert.equal(result.title, 'A readable title');
  assert.equal(result.kind.length, 60);
  assert.equal(result.description.length, 400);
  assert.equal(result.thumbnail, 'https://upload.wikimedia.org/example.jpg');
  assert.equal(normalizeArticle({ title: 'T'.repeat(300), url: result.url }).title.length, 200);
});

test('malformed saved articles are discarded and unsafe optional media is ignored', () => {
  for (const value of [null, false, 3, 'article', {}, { title: 'Title' }, { title: '', url: 'https://example.com' }, { title: 123, url: 'https://example.com' }, { title: 'Title', url: 'javascript:alert(1)' }]) {
    assert.equal(normalizeArticle(value), null);
  }
  const result = normalizeArticle({ title: '<script>alert(1)</script>', url: 'https://example.com', kind: null, description: {}, thumbnail: 'javascript:alert(1)' });
  assert.equal(result.title, '<script>alert(1)</script>');
  assert.equal(result.kind, 'Wikipedia');
  assert.equal(result.description, '');
  assert.equal(result.thumbnail, null);
});

test('invalid stored shortcuts restore independent defaults while an empty list stays empty', () => {
  for (const value of [undefined, null, {}, 'bad data']) {
    const defaults = normalizeShortcuts(value);
    assert.equal(defaults.length, 4);
    defaults[0].name = 'Changed locally';
    assert.equal(normalizeShortcuts(value)[0].name, 'Wikipedia');
  }
  assert.deepEqual(normalizeShortcuts([]), []);
});

test('shortcut validation drops malformed entries, trims names and caps the list at eight', () => {
  const entries = [null, {}, { name: ' ', url: 'https://example.com' }, { name: 'Unsafe', url: 'data:text/html,test' }, { name: 'Credentials', url: 'https://user:password@example.com' }, ...Array.from({ length: 12 }, (_, index) => ({ name: `  ${'N'.repeat(40)} ${index} `, url: `https://example.com/${index}` }))];
  const shortcuts = normalizeShortcuts(entries);
  assert.equal(shortcuts.length, 8);
  assert.ok(shortcuts.every((item) => item.name.length === 32));
  assert.equal(shortcuts[0].url, 'https://example.com/0');
  assert.equal(shortcuts[7].url, 'https://example.com/7');
});
