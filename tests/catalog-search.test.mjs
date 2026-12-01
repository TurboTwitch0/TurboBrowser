import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../catalog.mjs';
import { catalogTopics, rankCatalog } from '../catalog-search.mjs';

const ids = results => results.map(site => site.id);

test('catalog contains unique HTTPS sites across its available topics', () => {
  assert.ok(catalog.length >= 90);
  assert.equal(new Set(ids(catalog)).size, catalog.length);
  assert.equal(new Set(catalog.map(site => site.url)).size, catalog.length);
  assert.equal(catalogTopics[0], 'All');
  assert.deepEqual(new Set(catalog.map(site => site.category)), new Set(catalogTopics.slice(1)));
  for (const site of catalog) {
    const destination = new URL(site.url);
    assert.equal(destination.protocol, 'https:');
    assert.doesNotMatch(destination.hostname, /(?:^|\.)(?:google|bing|yahoo|duckduckgo)\./i);
    assert.match(site.id, /^[a-z\d][a-z\d-]*$/);
    assert.ok(site.name && site.description && site.tags.length > 0);
  }
});

test('search ranks exact titles, domains, compact names, and phrases', () => {
  assert.equal(rankCatalog(catalog, 'radio garden')[0].id, 'radiogarden');
  assert.equal(rankCatalog(catalog, 'radio.garden')[0].id, 'radiogarden');
  assert.equal(rankCatalog(catalog, 'arena')[0].id, 'arena');
  assert.equal(rankCatalog(catalog, 'its nice that')[0].id, 'itsnicethat');
  assert.ok(ids(rankCatalog(catalog, 'science interactive')).includes('explorabl'));
});

test('topic filtering applies before text matching, with stable unsearched order', () => {
  const nature = catalog.filter(site => site.category === 'Nature');
  assert.deepEqual(rankCatalog(catalog, '', 'Nature'), nature);
  assert.ok(rankCatalog(catalog, 'space', 'Nature').length > 0);
  assert.ok(rankCatalog(catalog, 'space', 'Nature').every(site => site.category === 'Nature'));
  assert.deepEqual(rankCatalog(catalog, 'cosmos', 'Nature'), []);
  const result = rankCatalog(catalog);
  assert.deepEqual(result, catalog);
  assert.notEqual(result, catalog);
});

test('short prefixes and simple plurals match, with conservative typo fallback', () => {
  const studio = { id:'studio', name:'Café d’Art', domain:'studio.example', description:'A collection of prints.', category:'Design', tags:['story', 'class'] };
  assert.deepEqual(rankCatalog([studio], "cafe d'art"), [studio]);
  for (const query of ['art', 'stories', 'classes', 'pri']) assert.deepEqual(rankCatalog([studio], query), [studio]);
  assert.deepEqual(ids(rankCatalog(catalog, 'excalidrw')), ['excalidraw']);
  const notes = { id:'notes', name:'Garden Notes', domain:'nature.example', description:'Planting tips.', category:'Nature', tags:['wildlife'] };
  const exact = { ...notes, id:'exact', name:'Gardne', tags:[] };
  assert.deepEqual(rankCatalog([notes], 'gardne'), [notes]);
  assert.deepEqual(rankCatalog([notes, exact], 'gardne'), [exact]);
  assert.deepEqual(rankCatalog([notes], 'gardne wildilfe'), []);
  assert.deepEqual(rankCatalog(catalog, 'unmatchednoisevalue'), []);
});
