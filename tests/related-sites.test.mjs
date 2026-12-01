import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog } from '../catalog.mjs';
import { relatedSites } from '../related-sites.mjs';

const record = (id, category, tags) => ({ id, url: `https://${id}.example/`, category, tags });
const ids = sites => sites.map(site => site.id);
const site = id => catalog.find(entry => entry.id === id);

test('specific overlap outranks topic alone and shared generic labels', () => {
  const original = record('sky', 'Nature', ['astronomy', 'planetarium', 'interactive']);
  const otherTopic = record('star-tool', 'Tools', ['planetarium']);
  const sameTopic = record('star-stories', 'Nature', ['astronomy']);
  const sameTopicLater = record('stargazing', 'Nature', ['Astronomy']);
  const unrelated = record('rivers', 'Nature', ['interactive', 'water']);
  const related = relatedSites(original, [original, sameTopic, unrelated, otherTopic, sameTopicLater]);
  assert.deepEqual(ids(related), ['star-tool', 'star-stories', 'stargazing']);
  assert.equal(related[0], otherTopic, 'callers get the original catalog record');
});

test('unlisted sources, generic overlap and duplicate destinations are excluded', () => {
  const original = record('timer', 'Tools', ['focus', 'Focus', 'utility']);
  const related = record('interval', 'Tools', ['focus']);
  const unrelated = record('convert', 'Tools', ['utility']);
  const catalog = [original, related, unrelated, related, { ...related, id: 'interval-alias' }];
  assert.deepEqual(ids(relatedSites(original, catalog, 1)), ['interval']);
  assert.deepEqual(ids(relatedSites(original, catalog)), ['interval']);
  assert.deepEqual(relatedSites({ ...original, url: 'https://direct.example/' }, catalog), []);
  assert.deepEqual(relatedSites(record('unknown', 'Tools', ['focus']), catalog), []);
  assert.deepEqual(relatedSites(unrelated, catalog), []);
});

test('the catalog gives relevant alternatives for fonts, astronomy, and music', () => {
  const fonts = relatedSites(site('fontsquirrel'), catalog);
  assert.equal(fonts.length, 3);
  assert.ok(fonts.every(entry => entry.tags.includes('fonts')));
  const astronomy = relatedSites(site('nasascience'), catalog);
  assert.equal(astronomy.length, 3);
  assert.ok(astronomy.every(entry => entry.tags.includes('astronomy')));
  const music = relatedSites(site('radiogarden'), catalog);
  assert.equal(music[0].id, 'musicmap');
  assert.ok(music.every(entry => entry.tags.includes('music')));
});
