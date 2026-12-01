import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollectionStore } from '../collection-store.mjs';

function fixture(locks) {
  const data = new Map();
  let failed = false;
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      if (failed) throw new Error('Storage unavailable');
      data.set(key, value);
    },
  };
  const options = { key: 'items', normalize: value => Array.isArray(value) ? [...value] : [], storage: () => storage, locks };
  return { data, storage, options, fail: value => { failed = value; } };
}
const add = item => items => ({ items: items.includes(item) ? items : [...items, item] });

test('unreadable saved JSON survives edits and a later repaired collection is not overwritten', async () => {
  const { data, options } = fixture();
  const damaged = '[{"name":"Original saved item"';
  data.set('items', damaged);
  const store = createCollectionStore(options);
  assert.equal(store.getStorageIssue(), null);
  assert.deepEqual(store.read(), []);
  assert.equal(store.getStorageIssue(), 'unreadable');
  const edited = await store.update(add('Visit item'));
  assert.equal(edited.stored, false);
  assert.deepEqual(store.read(), ['Visit item']);
  assert.equal(data.get('items'), damaged, 'editing must preserve the original damaged bytes');
  data.set('items', JSON.stringify(['Repaired item']));
  assert.equal((await store.update(add('Another visit item'))).stored, false);
  assert.deepEqual(store.read(), ['Visit item', 'Another visit item']);
  assert.equal(store.getStorageIssue(), 'unreadable');
  assert.deepEqual(createCollectionStore(options).read(), ['Repaired item']);
});

test('a collection damaged after a successful read retains its last readable items for the visit', async () => {
  const { data, options } = fixture();
  data.set('items', JSON.stringify(['Existing item']));
  const store = createCollectionStore(options);
  assert.deepEqual(store.read(), ['Existing item']);
  assert.equal(store.getStorageIssue(), null);
  data.set('items', '{broken');
  const edited = await store.update(add('Visit item'));
  assert.equal(edited.stored, false);
  assert.deepEqual(store.read(), ['Existing item', 'Visit item']);
  assert.equal(store.getStorageIssue(), 'unreadable');
  assert.equal(data.get('items'), '{broken');
});

test('rapid operations and stale store instances preserve the latest collection', async () => {
  const { data, options } = fixture();
  const first = createCollectionStore(options);
  const second = createCollectionStore(options);
  first.read(); second.read();
  await first.update(add('A'));
  await Promise.all([second.update(add('B')), second.update(add('C')), second.update(add('B'))]);
  assert.deepEqual(JSON.parse(data.get('items')), ['A', 'B', 'C']);
  assert.deepEqual(first.read(), ['A', 'B', 'C']);
});

test('a failed write stays visit-only after storage recovers and preserves remote data', async () => {
  const { data, options, fail } = fixture();
  const store = createCollectionStore(options);
  await store.update(add('Stored'));
  assert.equal(store.getStorageIssue(), null);
  fail(true);
  assert.equal((await store.update(add('Visit'))).stored, false);
  assert.equal(store.getStorageIssue(), 'unavailable');
  fail(false);
  data.set('items', JSON.stringify(['Stored', 'Remote']));
  assert.equal((await store.update(add('Another visit item'))).stored, false);
  assert.deepEqual(store.read(), ['Stored', 'Visit', 'Another visit item']);
  assert.equal(store.getStorageIssue(), 'unavailable');
  assert.deepEqual(JSON.parse(data.get('items')), ['Stored', 'Remote']);
  assert.deepEqual(createCollectionStore(options).read(), ['Stored', 'Remote']);
});

test('a blocked first read uses visit-only defaults without overwriting later permanent data', async () => {
  const { data, storage, options } = fixture();
  let blocked = true;
  let attempts = 0;
  const store = createCollectionStore({ ...options, storage: () => {
    attempts++;
    if (blocked) throw new Error('Storage access denied');
    return storage;
  } });
  assert.equal(store.getStorageIssue(), null);
  assert.equal(attempts, 0, 'checking the issue must not access storage');
  assert.deepEqual(store.read(), []);
  assert.equal(store.getStorageIssue(), 'unavailable');
  blocked = false;
  data.set('items', JSON.stringify(['Remote']));
  const result = await store.update(add('Visit'));
  assert.equal(result.stored, false);
  assert.deepEqual(store.read(), ['Visit']);
  assert.equal(store.getStorageIssue(), 'unavailable');
  assert.equal(attempts, 1, 'visit-only changes must not retry storage');
  assert.deepEqual(JSON.parse(data.get('items')), ['Remote']);
});

test('native lock callbacks read current data after waiting, with a safe restricted-browser fallback', async () => {
  let release;
  const waits = new Promise(resolve => { release = resolve; });
  const names = [];
  const { data, options } = fixture({ request: async (name, run) => { names.push(name); await waits; return run(); } });
  const store = createCollectionStore(options);
  const pending = store.update(add('Local'));
  data.set('items', JSON.stringify(['Remote']));
  release();
  await pending;
  assert.deepEqual(JSON.parse(data.get('items')), ['Remote', 'Local']);
  assert.deepEqual(names, ['turbobrowser-storage:items']);
  const fallback = createCollectionStore({ ...options, locks: { request: async () => { throw new Error('Restricted'); } } });
  await fallback.update(add('Fallback'));
  assert.deepEqual(JSON.parse(data.get('items')), ['Remote', 'Local', 'Fallback']);
});
