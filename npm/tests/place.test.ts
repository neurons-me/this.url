// place.test.ts -- the place contract (../src/place.ts, design ../../docs/URL-DOM.md §1). Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alterEgo, alterEgoTarget, decodePart, formatPlace, place, PlaceError, queryEntries, readAlterEgo, writeSegment } from '../src/place.ts';

const CASES = [
  'https://es.wikipedia.org/wiki/Pastor_alemán?oldid=123#Historia',
  'https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=123#Historia',
  'https://x.org/a%2Fb/c',                        // an escaped slash is one segment
  'https://x.org/%41/b',                           // an unneeded escape stays as it was
  'https://x.org/q?b=2&a=1&b=3',                   // order and repeats
  'https://x.org/q?a&&b=&c',                       // empty parts, a vs a=
  'https://x.org/q?',                              // bare ?
  'https://x.org/q#',                              // bare #
  'https://x.org/q?a=1+2&c=%2B#frag&x=1',          // + and an escaped +, & in the fragment
  'https://x.org/a b/ñ?q=ü ö#sección 2',           // spaces and non-ASCII
  'https://x.org/#:~:text=three%20lines,end',      // a text fragment
  'https://x.org:8443/a/',                         // port, trailing slash
  'http://[::1]:8080/p?#',                         // IPv6
  'https://user.example/a;b=c/d@e:f!$\'()*,',      // sub-delimiters
  'file:///Users/me/notes/page.html#p3',
  'https://X.ORG/A',                               // host case
  'https://x.org',                                 // no path at all
  'https://x.org/bad%ZZescape/%C3',               // malformed escapes
];

test('href is the exact WHATWG serialization; formatPlace rebuilds it; input is kept as received', () => {
  for (const input of CASES) {
    const p = place(input);
    assert.equal(p.href, new URL(input).href, input);
    assert.equal(formatPlace(p), p.href, `formatPlace: ${input}`);
    assert.equal(p.input, input);
    const again = place(p.href);
    assert.deepEqual({ ...again, input: '' }, { ...p, input: '' }, `idempotent: ${input}`);
  }
});

test('the query is an ordered list of raw parts: repeats, order, a vs a=, empty parts, null vs []', () => {
  assert.deepEqual(place('https://x.org/q?b=2&a=1&b=3').query, [
    { name: 'b', value: '2' }, { name: 'a', value: '1' }, { name: 'b', value: '3' },
  ]);
  assert.deepEqual(place('https://x.org/q?a&&b=&c').query, [
    { name: 'a', value: null }, { name: '', value: null }, { name: 'b', value: '' }, { name: 'c', value: null },
  ]);
  assert.equal(place('https://x.org/q').query, null);
  assert.deepEqual(place('https://x.org/q?').query, []);
  assert.deepEqual(queryEntries(place('https://x.org/q?a=1+2&c=%2B')), [['a', '1 2'], ['c', '+']]);
});

test('path and fragment are raw; null vs empty fragment', () => {
  const p = place('https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n#Historia');
  assert.deepEqual(p.path, ['wiki', 'Pastor_alem%C3%A1n']);
  assert.equal(decodePart(p.path[1]), 'Pastor_alemán');
  assert.equal(p.fragment, 'Historia');
  assert.deepEqual(place('https://x.org/a%2Fb/c').path, ['a%2Fb', 'c'], 'an escaped slash is not a separator');
  assert.deepEqual(place('https://x.org/a/').path, ['a', '']);
  assert.deepEqual(place('https://x.org').path, [''], 'the normalized href has a root slash');
  assert.equal(place('https://x.org/q').fragment, null);
  assert.equal(place('https://x.org/q#').fragment, '');
  assert.equal(place('https://x.org:8443/a').host, 'x.org:8443');
  assert.equal(place('https://X.ORG/A').host, 'x.org');
});

test('not a place: not a URL, another scheme, credentials', () => {
  for (const bad of ['not a url', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.c', 'https://u:p@x.org/', 'https://cleaker.me@evil.example/']) {
    assert.throws(() => place(bad), PlaceError, bad);
  }
});

test('alter ego: a projection (lossy on purpose) -- different URLs, same me://', () => {
  const same = [
    'https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=123#Historia',
    'http://es.wikipedia.org:8080/wiki/Pastor_alemán',
    'https://ES.wikipedia.org/wiki/Pastor_alemán/',
  ].map((u) => alterEgo(place(u)));
  assert.equal(new Set(same).size, 1, same.join(' | '));
  assert.equal(same[0], 'me://es.wikipedia.org/wiki["Pastor_alemán"]');
  assert.equal(alterEgo(place('https://x.org/')), 'me://x.org');
  assert.equal(alterEgo(place('https://cleaker.me/docs/en/The-Model')), 'me://cleaker.me/docs.en.The-Model');
});

test('segment keys: plain identifiers bare; everything else quoted with escapes, never a loose bracket or quote', () => {
  assert.equal(writeSegment('wiki'), 'wiki');
  assert.equal(writeSegment('a.b'), '["a.b"]');
  assert.equal(writeSegment('a/b'), '["a/b"]');
  assert.equal(writeSegment('x"y'), '["x\\"y"]');
  assert.equal(writeSegment('x\\y'), '["x\\\\y"]');
  assert.equal(writeSegment('a]b[c'), '["a\\u005Db\\u005Bc"]');
  assert.equal(writeSegment(''), '[""]');
});

test('readAlterEgo recovers exactly the segments the writer was given', () => {
  const segs = ['wiki', 'Pastor_alemán', 'a.b', 'a/b', 'x"y', 'x\\y', 'a]b[c', 'a b', '100%', 'tab\there', 'emoji 🐕', '-', '0'];
  const me = `me://h.test/${segs.map((s, i) => { const w = writeSegment(s); return w.startsWith('[') || i === 0 ? w : `.${w}`; }).join('')}`;
  assert.deepEqual(readAlterEgo(me), { host: 'h.test', op: null, segments: segs });
  const target = alterEgoTarget(place('https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n'));
  assert.equal(target, 'me://es.wikipedia.org:read/wiki["Pastor_alemán"]');
  assert.deepEqual(readAlterEgo(target), { host: 'es.wikipedia.org', op: 'read', segments: ['wiki', 'Pastor_alemán'] });
  assert.equal(alterEgoTarget(place('https://x.org/')), 'me://x.org:read/_', 'the root, as the monad writes it');
  assert.deepEqual(readAlterEgo('me://x.org:read/_').segments, []);
  assert.equal(writeSegment('_'), '["_"]', 'a real _ segment is not the root');
  assert.deepEqual(readAlterEgo(alterEgoTarget(place('https://x.org/_'))).segments, ['_']);
  assert.deepEqual(readAlterEgo(alterEgoTarget(place('http://[::1]:8080/p'))), { host: '[::1]', op: 'read', segments: ['p'] });
  for (const u of CASES.filter((c) => c.startsWith('http'))) {
    const p = place(u);
    const expected = p.path.map(decodePart).filter((s) => s !== '');
    assert.deepEqual(readAlterEgo(alterEgo(p)).segments, expected, u);
  }
  assert.throws(() => readAlterEgo('me://h/["open'), PlaceError);
  assert.throws(() => readAlterEgo('me://h/["bad\\q"]'), PlaceError);
  assert.throws(() => readAlterEgo('https://h/x'), PlaceError);
});
