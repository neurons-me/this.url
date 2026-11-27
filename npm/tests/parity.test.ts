// parity.test.ts -- the place functions moved into this.url behave exactly as their originals in cleaker and GUI.
// Same inputs through both, results compared. Until this.url is published, cleaker and GUI keep their own copies;
// when they switch to importing this.url, this test is what says nothing changed.
// Run: ../../GUI/Typescript/node_modules/.bin/tsx --test tests/parity.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as mine from '../src/surface.ts';
import * as myAt from '../src/at.ts';
import * as myArrival from '../src/arrival.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const allThis = path.resolve(here, '../../../..');
const load = (rel: string) => import(pathToFileURL(path.join(allThis, rel)).href);
const cleaker = await load('modules/cleaker/Typescript/src/position/position.ts');
const gui = await load('packages/GUI/Typescript/src/react/positionExpression.ts');
const guiArrival = await load('packages/GUI/Typescript/src/gui/All.This/Cleaker/arrivalPlace.ts');

const URLS = [
  'https://cleaker.me/', 'https://cleaker.me/index.html', 'https://cleaker.me/users?q=ana#keys',
  'https://neurons-me.github.io/Cleaker/', 'https://neurons-me.github.io/Cleaker/index.html#notes',
  'https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=1#Historia', 'http://cleaker.me/x', 'http://localhost:5173/users',
  'http://foo.localhost/', 'http://[::1]:3000/p', 'https://x.org/a%2Fb/c', 'https://x.org/q?a=1&b=2+3&c=%2B#frag&x=1',
  'https://x.org/a b/ñ?q=ü#sección 2', 'https://x.org/#:~:text=three%20lines', 'https://x.org/bad%ZZescape/%C3',
  'file:///Users/me/notes/Mi%20doc.html', 'file:///',
];
const pageOf = (u: string) => { const x = new URL(u); return { protocol: x.protocol, origin: x.origin, host: x.host, pathname: x.pathname, search: x.search, hash: x.hash }; };

test('surface (from cleaker): surfaceOf / positionOf / placePath identical', () => {
  for (const u of URLS) {
    const p = pageOf(u);
    assert.deepEqual(mine.surfaceOf(p), cleaker.surfaceOf(p), u);
    assert.deepEqual(mine.surfaceOf(p, { forceScheme: true }), cleaker.surfaceOf(p, { forceScheme: true }), u);
    for (const ns of ['', 'cleaker.me', 'ana.cleaker.me']) assert.deepEqual(mine.positionOf(ns, p), cleaker.positionOf(ns, p), `${ns} ${u}`);
    assert.equal(mine.placePath(p.pathname), cleaker.placePath(p.pathname), u);
  }
  assert.deepEqual(mine.surfaceOf(null), cleaker.surfaceOf(null));
});

test('at (from GUI): pagePlaceUrl / atParam / withAt / placeAfterHost identical', () => {
  for (const u of URLS) {
    const p = pageOf(u);
    assert.equal(myAt.pagePlaceUrl(p), gui.pagePlaceUrl(p), u);
    assert.equal(myAt.atParam(u), gui.atParam(u), u);
    assert.equal(myAt.withAt('https://cleaker.me/?x=1#h', u), gui.withAt('https://cleaker.me/?x=1#h', u), u);
    assert.equal(myAt.placeAfterHost(p), gui.placeAfterHost(p), u);
  }
  assert.equal(myAt.atParam('not a url & #'), gui.atParam('not a url & #'));
});

test('arrival (from GUI): readArrivalPlace / withoutArrival / takeArrival identical', () => {
  const ats = [...URLS, 'javascript:alert(1)', 'data:text/html,x', 'https://cleaker.me@evil.example/', '', 'https://'];
  for (const at of ats) {
    const search = `?x=1&at=${encodeURIComponent(at)}`;
    assert.deepEqual(myArrival.readArrivalPlace(search, 'https://cleaker.me/'), guiArrival.readArrivalPlace(search, 'https://cleaker.me/'), at);
    assert.equal(myArrival.withoutArrival(search), guiArrival.withoutArrival(search), at);
  }
  const env = () => {
    const store = new Map<string, string>();
    const e: any = { location: new URL('https://cleaker.me/?at=https://x.org/a%23b#top'), storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } };
    e.history = { state: null, replaceState: (_d: unknown, _u: string, url?: string) => { e.location = new URL(url!, e.location.href); } };
    return e;
  };
  myArrival.resetArrivalForTests(); guiArrival.resetArrivalForTests();
  const a = env(), b = env();
  assert.deepEqual(myArrival.takeArrival(a), guiArrival.takeArrival(b));
  assert.equal(a.location.href, b.location.href);
  myArrival.resetArrivalForTests(); guiArrival.resetArrivalForTests();
});
