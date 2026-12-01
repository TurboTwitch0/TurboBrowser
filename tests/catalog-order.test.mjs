import test from 'node:test';
import assert from 'node:assert/strict';
import { orderSavedSites } from '../catalog-order.mjs';
import { rankCatalog } from '../catalog-search.mjs';

const sites = [
  { id: 'zeta', name: 'Zeta', category: 'Culture', domain: 'zeta.example', tags: ['space'], description: 'A collection.' },
  { id: 'cafe-new', name: 'café', category: 'Design', domain: 'new.example', tags: ['space'], description: 'A collection.' },
  { id: 'cafe-old', name: 'Cafe', category: 'Design', domain: 'old.example', tags: ['space'], description: 'A collection.' },
  { id: 'alpha', name: 'alpha', category: 'Culture', domain: 'alpha.example', tags: ['space'], description: 'A collection.' },
  { id: 'exact', name: 'Space', category: 'Nature', domain: 'space.example', tags: [], description: 'A collection.' },
  { id: 'unsaved', name: 'Unsaved', category: 'Culture', domain: 'unsaved.example', tags: ['space'], description: 'A collection.' },
];
const savedIds = ['cafe-old', 'missing', 'zeta', 'cafe-new', 'zeta', 'alpha', 'exact'];
const ids = (matches) => matches.map(({ id }) => id);

test('recent sorting follows recorded IDs and omits unknown IDs and duplicates', () => {
  const recent = ['cafe-old', 'zeta', 'cafe-new', 'alpha', 'exact'];
  assert.deepEqual(ids(orderSavedSites(sites, savedIds)), recent);
  for (const order of ['constructor', '__proto__', 'invalid', null]) {
    assert.deepEqual(ids(orderSavedSites(sites, savedIds, order)), recent);
  }
  assert.deepEqual(orderSavedSites(sites, []), []);
  assert.deepEqual(savedIds, ['cafe-old', 'missing', 'zeta', 'cafe-new', 'zeta', 'alpha', 'exact']);
});

test('name and topic sorts preserve recency for equivalent names', () => {
  assert.deepEqual(ids(orderSavedSites(sites, savedIds, 'name')), ['alpha', 'cafe-old', 'cafe-new', 'exact', 'zeta']);
  assert.deepEqual(ids(orderSavedSites(sites, savedIds, 'topic')), ['alpha', 'zeta', 'cafe-old', 'cafe-new', 'exact']);
  assert.deepEqual(ids(sites), ['zeta', 'cafe-new', 'cafe-old', 'alpha', 'exact', 'unsaved']);
});

test('the selected order breaks search ties while the best match still ranks first', () => {
  const byName = orderSavedSites(sites, savedIds, 'name');
  assert.deepEqual(ids(rankCatalog(byName, 'space')), ['exact', 'alpha', 'cafe-old', 'cafe-new', 'zeta']);
  assert.deepEqual(ids(rankCatalog(byName, 'space', 'Design')), ['cafe-old', 'cafe-new']);
});
