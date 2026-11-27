// place.test.ts -- the place contract (../src/place.ts, design ../../docs/en/URL-and-DOM.md §1). Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePart, formatPlace, place, PlaceError, queryEntries } from '../src/place.ts';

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
