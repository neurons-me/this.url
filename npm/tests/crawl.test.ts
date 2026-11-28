// crawl.test.ts -- the crawler against a fake site (no network). Run: node --test tests/crawl.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crawl, linksOf, titleOf, type FetchPage } from '../src/crawl.ts';

const SITE: Record<string, { status?: number; type?: string; body?: string }> = {
  'https://site.test/wiki/Pastor_alem%C3%A1n': { body: `<html><head><title>Pastor &amp; alemán</title></head><body>
    <a href="/wiki/Lobo">Lobo</a>
    <a href='../wiki/Perro?x=1&amp;y=2'>Perro <b>doméstico</b></a>
    <a href=/wiki/Lobo#Historia>Lobo, historia</a>
    <a href="#Historia">aquí mismo</a>
    <a href="javascript:alert(1)">x</a><a href="mailto:a@b.c">m</a>
    <a href="https://other.test/page">fuera</a>
    <a name="anchor">sin href</a>
    <a href="/files/foto.jpg">foto</a>
  </body></html>` },
  'https://site.test/wiki/Lobo': { body: `<title>Lobo</title><a href="Pastor_alem%C3%A1n">vuelta</a><a href="/wiki/Zorro">Zorro</a>` },
  'https://site.test/wiki/Perro?x=1&y=2': { body: `<title>Perro</title>` },
  'https://other.test/page': { body: `<title>Other</title><a href="/deeper">deeper</a>` },
  'https://site.test/files/foto.jpg': { type: 'image/jpeg', body: '' },
  'https://site.test/wiki/Zorro': { status: 404 },
};

const fakeFetch = (log: string[] = []): FetchPage => async (href) => {
  log.push(href);
  const p = SITE[href];
  if (!p) return { status: 404 };
  return { status: p.status ?? 200, contentType: p.type ?? 'text/html; charset=utf-8', body: p.body };
};

test('links are resolved against the page, entities decoded, only http(s), in order', () => {
  const links = linksOf(SITE['https://site.test/wiki/Pastor_alem%C3%A1n'].body!, 'https://site.test/wiki/Pastor_alem%C3%A1n');
  assert.deepEqual(links.map((l) => l.href), [
    'https://site.test/wiki/Lobo',
    'https://site.test/wiki/Perro?x=1&y=2',
    'https://site.test/wiki/Lobo#Historia',
    'https://site.test/wiki/Pastor_alem%C3%A1n#Historia',
    'https://other.test/page',
    'https://site.test/files/foto.jpg',
  ]);
  assert.equal(links[1].text, 'Perro doméstico');
  assert.equal(titleOf('<title>Pastor &amp; alemán</title>'), 'Pastor & alemán');
});

test('<base href> is honored', () => {
  assert.deepEqual(linksOf('<base href="https://cdn.test/docs/"><a href="a.html">a</a>', 'https://site.test/x').map((l) => l.href), ['https://cdn.test/docs/a.html']);
});

test('depth 0: the start is read, its links are pending nodes, edges are deduped by page', async () => {
  const log: string[] = [];
  const g = await crawl('https://site.test/wiki/Pastor_alemán', { fetchPage: fakeFetch(log), depth: 0 });
  assert.deepEqual(log, ['https://site.test/wiki/Pastor_alem%C3%A1n'], 'only the start is fetched');
  assert.equal(g.root, 'https://site.test/wiki/Pastor_alem%C3%A1n');
  const start = g.nodes.find((n) => n.key === g.root)!;
  assert.deepEqual([start.status, start.title, start.depth], ['ok', 'Pastor & alemán', 0]);
  // Lobo and Lobo#Historia are one page: one node, one edge; #Historia on the page itself is not an edge
  assert.deepEqual(g.edges.map((e) => e.to), [
    'https://site.test/wiki/Lobo', 'https://site.test/wiki/Perro?x=1&y=2', 'https://other.test/page', 'https://site.test/files/foto.jpg',
  ]);
  assert.ok(g.nodes.filter((n) => n.key !== g.root).every((n) => n.status === 'pending' && n.depth === 1));
  assert.equal(g.nodes.find((n) => n.key === 'https://site.test/wiki/Lobo')!.place.host, 'site.test', 'nodes are declared places');
});

test('depth 1: links are read; loops do not repeat; non-HTML is skipped; errors are kept as errors', async () => {
  const log: string[] = [];
  const g = await crawl('https://site.test/wiki/Pastor_alemán', { fetchPage: fakeFetch(log), depth: 1 });
  assert.equal(new Set(log).size, log.length, 'no page fetched twice');
  const st = Object.fromEntries(g.nodes.map((n) => [n.key, n.status]));
  assert.equal(st['https://site.test/wiki/Lobo'], 'ok');
  assert.equal(st['https://site.test/files/foto.jpg'], 'skipped');
  assert.equal(st['https://site.test/wiki/Zorro'], 'pending', 'depth 2: found, not read');
  assert.ok(g.edges.some((e) => e.from === 'https://site.test/wiki/Lobo' && e.to === g.root), 'the link back is an edge, not a new node');
  assert.equal(g.nodes.filter((n) => n.key === g.root).length, 1);
});

test('limits: maxPages, sameHost, abort', async () => {
  const log: string[] = [];
  await crawl('https://site.test/wiki/Pastor_alemán', { fetchPage: fakeFetch(log), depth: 3, maxPages: 2 });
  assert.equal(log.length, 2);
  const log2: string[] = [];
  const g = await crawl('https://site.test/wiki/Pastor_alemán', { fetchPage: fakeFetch(log2), depth: 2, sameHost: true });
  assert.ok(!log2.includes('https://other.test/page'), 'another host is not read');
  assert.equal(g.nodes.find((n) => n.key === 'https://other.test/page')!.status, 'pending', 'but it is in the graph');
  const ac = new AbortController(); ac.abort();
  const g3 = await crawl('https://site.test/wiki/Pastor_alemán', { fetchPage: fakeFetch(), depth: 2, signal: ac.signal });
  assert.equal(g3.nodes.length, 1);
});

test('a fetch that throws, or a 404 start, is an error node, never a crash', async () => {
  const g = await crawl('https://site.test/nope', { fetchPage: fakeFetch() });
  assert.deepEqual([g.nodes[0].status, g.nodes[0].error], ['error', 'HTTP 404']);
  const g2 = await crawl('https://site.test/x', { fetchPage: async () => { throw new Error('offline'); } });
  assert.deepEqual([g2.nodes[0].status, g2.nodes[0].error], ['error', 'offline']);
});
