// record.test.ts -- the this.url record (../src/record.ts), with an in-memory tree. The real me:// resolution is
// tests/resolve.e2e.test.ts. Run: node --test tests/record.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { place } from '../src/place.ts';
import { declareUrl, indexKey, newRecordId, readUrlRecord, recordAddress, RecordError, saveUrl, type RecordIO } from '../src/record.ts';

const memoryIO = () => {
  const tree = new Map<string, unknown>();
  const io: RecordIO = { read: async (p) => (tree.has(p) ? structuredClone(tree.get(p)) : undefined), write: async (p, v) => void tree.set(p, structuredClone(v)) };
  return { io, tree };
};

const WIKI = 'https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=123#Historia';

test('the record: text fields only, all derived from href; reads back to the same place', () => {
  const r = declareUrl(place(WIKI));
  assert.deepEqual(r, {
    type: 'this.url', version: 1, href: WIKI, scheme: 'https', host: 'es.wikipedia.org',
    pathname: '/wiki/Pastor_alem%C3%A1n', search: '?oldid=123', hash: '#Historia',
  });
  for (const v of Object.values(r)) assert.ok(typeof v === 'string' || typeof v === 'number');
  assert.deepEqual({ ...readUrlRecord(r), input: '' }, { ...place(WIKI), input: '' });
  assert.equal(declareUrl(place('https://x.org/q')).search, '');
  assert.equal(declareUrl(place('https://x.org/q?')).search, '?');
  assert.equal(declareUrl(place('https://x.org/q')).hash, '');
  assert.equal(declareUrl(place('https://x.org/q#')).hash, '#');
});

test('a record whose fields disagree with its href is refused, not repaired', () => {
  const r = declareUrl(place(WIKI));
  for (const bad of [
    { ...r, host: 'evil.example' },
    { ...r, search: '?oldid=999' },
    { ...r, hash: '' },
    { ...r, href: 'https://ES.wikipedia.org/wiki/x' },   // not normalized
    { ...r, type: 'other' },
    { ...r, version: 2 },
    { ...r, href: 'javascript:alert(1)' },
    null, 'https://x.org',
  ]) assert.throws(() => readUrlRecord(bad), (e: Error) => e instanceof RecordError || e.name === 'PlaceError' || e instanceof Error, JSON.stringify(bad));
});

test('ids are random and opaque; the index key depends only on the exact href', async () => {
  const ids = new Set(Array.from({ length: 200 }, newRecordId));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^page_[0-9a-f]{32}$/);
  assert.equal(await indexKey(WIKI), await indexKey(WIKI));
  assert.notEqual(await indexKey(WIKI), await indexKey(WIKI.replace('123', '124')), 'another revision is another place');
  assert.notEqual(await indexKey('https://x.org/a'), await indexKey('https://x.org/a#b'), 'another fragment is another place');
  assert.match(await indexKey(WIKI), /^h_[0-9a-f]{64}$/);
  assert.equal(recordAddress('suign.cleaker.me', [...ids][0]), `me://suign.cleaker.me:read/web.pages.${[...ids][0]}`);
  assert.throws(() => recordAddress('suign.cleaker.me', 'page001'), RecordError);
});

test('saveUrl: the same href reuses its record; a duplicate is explicit; another place is another record', async () => {
  const { io, tree } = memoryIO();
  const a = await saveUrl(io, WIKI);
  assert.equal(a.reused, false);
  assert.equal(a.path, `web.pages.${a.id}`);
  assert.deepEqual(tree.get(a.path), declareUrl(place(WIKI)));
  assert.equal(tree.get(`web.index.${await indexKey(WIKI)}`), a.id);
  // the same href, written differently: normalized to the same href, same record
  const b = await saveUrl(io, 'https://es.wikipedia.org/wiki/Pastor_alemán?oldid=123#Historia');
  assert.deepEqual([b.id, b.reused], [a.id, true]);
  // explicit duplicate: a new record, the index still points at the first
  const c = await saveUrl(io, WIKI, { duplicate: true });
  assert.notEqual(c.id, a.id);
  assert.equal(tree.get(`web.index.${await indexKey(WIKI)}`), a.id);
  // another revision / fragment: another record
  const d = await saveUrl(io, WIKI.replace('123', '124'));
  assert.notEqual(d.id, a.id);
  // an index entry that points at another URL's (valid) record is refused, not reused
  tree.set(`web.index.${await indexKey(WIKI)}`, d.id);
  await assert.rejects(() => saveUrl(io, WIKI), /another URL/);
  tree.set(`web.index.${await indexKey(WIKI)}`, a.id);
  // an index entry that points at a corrupted record is refused, not silently reused
  tree.set(a.path, { ...declareUrl(place(WIKI)), host: 'evil.example' });
  await assert.rejects(() => saveUrl(io, WIKI), RecordError);
});
