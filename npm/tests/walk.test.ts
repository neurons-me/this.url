// walk.test.ts -- walk() against a fake site (no network). Run: node --test tests/walk.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walk, parseWalk, WalkError } from '../src/walk.ts';
import type { FetchPage } from '../src/crawl.ts';

const html = (title: string, links: Array<[string, string]>) => `<title>${title}</title>` + links.map(([h, t]) => `<a href="${h}">${t}</a>`).join('');
const SITE: Record<string, string> = {
  'https://w.test/wiki/Pastor': html('Pastor', [['/wiki/Portada', 'Portada'], ['#Historia', 'aquí'], ['/wiki/Lobo', 'Lobo'], ['/wiki/Alemania', 'Alemania'], ['https://other.test/x', 'fuera'], ['/wiki/Lobo#Dieta', 'Lobo, dieta']]),
  'https://w.test/wiki/Portada': html('Portada', [['/wiki/Pastor', 'Pastor']]),
  'https://w.test/wiki/Lobo': html('Lobo', [['/wiki/Zorro', 'Zorro'], ['/wiki/Pastor', 'Pastor'], ['/wiki/Coyote', 'Coyote']]),
  'https://w.test/wiki/Alemania': html('Alemania', [['/wiki/Berl%C3%ADn', 'Berlín'], ['/wiki/Lobo', 'Lobo'], ['/wiki/R%C3%ADn', 'Rin']]),
  'https://other.test/x': html('X', []),
  'https://w.test/wiki/Zorro': html('Zorro', []),
  'https://w.test/wiki/Berl%C3%ADn': html('Berlín', []),
};
const site = (log: string[] = []): FetchPage => async (href) => {
  log.push(href);
  return SITE[href] === undefined ? { status: 404 } : { status: 200, contentType: 'text/html', body: SITE[href] };
};
const START = 'https://w.test/wiki/Pastor';
const W = (k: string) => `https://w.test/wiki/${k}`;
const st = (g: { nodes: Array<{ key: string; status: string }> }, k: string) => g.nodes.find((n) => n.key === k)?.status;

test('links[1..2]: positions are 1-based, document order, distinct pages, self-links left out', async () => {
  const log: string[] = [];
  const g = await walk(START, 'links[1..2]', { fetchPage: site(log) });
  assert.deepEqual(g.reached, [W('Portada'), W('Lobo')]);
  assert.deepEqual(log, [START, W('Portada'), W('Lobo')], 'the start, then only what was selected');
  assert.equal(st(g, W('Alemania')), 'pending', 'seen, not followed');
  assert.deepEqual(g.steps, [{ text: 'links[1..2]', reached: 2 }]);
});

test('depth is the path: one step per .links, each from the pages the last step reached', async () => {
  const log: string[] = [];
  const g = await walk(START, 'links[text == "Alemania"].links[1..2]', { fetchPage: site(log) });
  assert.deepEqual(log, [START, W('Alemania'), W('Berl%C3%ADn'), W('Lobo')]);
  assert.deepEqual(g.reached, [W('Berl%C3%ADn'), W('Lobo')]);
  assert.equal(st(g, W('Portada')), 'pending', 'other branches of the start are not walked');
  assert.deepEqual(g.levels, [[START], [W('Alemania')], [W('Berl%C3%ADn'), W('Lobo')]]);
  assert.deepEqual(g.followed.map((e) => [e.step, e.from, e.to]), [[1, START, W('Alemania')], [2, W('Alemania'), W('Berl%C3%ADn')], [2, W('Alemania'), W('Lobo')]]);
});

test('followed is what each page selected, not every link between the levels', async () => {
  // Pastor's 3rd link is Alemania; Lobo's 3rd is Coyote. Pastor also links Lobo, but not as its 3rd: not followed.
  const g = await walk(START, 'links[["1","2"]].links[3..3]', { fetchPage: site() });
  assert.deepEqual(g.followed.filter((e) => e.step === 2).map((e) => [e.from, e.to]), [[W('Lobo'), W('Coyote')]]);
  assert.deepEqual(g.levels[2], [W('Coyote')]);
});

test('filters over href, text, host, path with && and || (the .me operators)', async () => {
  const host = await walk(START, 'links[host != "w.test"]', { fetchPage: site() });
  assert.deepEqual(host.reached, ['https://other.test/x']);
  const path = await walk(START, 'links[path == "/wiki/Lobo" || text == "Portada"]', { fetchPage: site() });
  assert.deepEqual(path.reached, [W('Portada'), W('Lobo')]);
  const both = await walk(START, 'links[host == "w.test" && text != "Portada"]', { fetchPage: site() });
  assert.deepEqual(both.reached, [W('Lobo'), W('Alemania')]);
  const decoded = await walk(START, 'links[text == "Alemania"].links[path == "/wiki/Berlín"]', { fetchPage: site() });
  assert.deepEqual(decoded.reached, [W('Berl%C3%ADn')], 'path is decoded; the key stays the exact href');
});

test('links, links[i] and key lists; a page reached twice is read once', async () => {
  const log: string[] = [];
  const g = await walk(START, 'links[["2","3"]].links[i]', { fetchPage: site(log) });
  assert.equal(new Set(log).size, log.length, 'no page read twice');
  assert.ok(g.reached.includes(W('Zorro')) && g.reached.includes(W('Berl%C3%ADn')));
  assert.equal((await walk(START, 'links', { fetchPage: site() })).reached.length, 4);
});

test('maxPages caps the reading: the rest stays pending and truncated says so', async () => {
  const log: string[] = [];
  const g = await walk(START, 'links.links', { fetchPage: site(log), maxPages: 3 });
  assert.equal(log.length, 3);
  assert.equal(g.truncated, true);
  assert.equal((await walk(START, 'links[1..1]', { fetchPage: site() })).truncated, false);
});

test('outside the grammar is refused, never guessed', () => {
  for (const bad of ['', 'pages[1]', 'links[x => x.a]', 'links[color == "red"]', 'links[1..', 'links["a]', 'links[]', 'links[hola]']) {
    assert.throws(() => parseWalk(bad), WalkError, bad);
  }
  assert.deepEqual(parseWalk('links[1..3].links[host == "a.b"]').map((s) => s.kind), ['keys', 'filter']);
});
