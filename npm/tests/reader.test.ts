// reader.test.ts -- the local reader's two protections. Run: node --test tests/reader.test.ts
// Only in-process servers on 127.0.0.1 are used (never the network): to reach them, a test classifies 127.0.0.1 as
// public or private on purpose, and maps made-up names to it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { classifyAddress, createLocalReader, readerHandler, ReaderRefusal, type AddressKind } from '../src/reader.ts';
import { READER_HEADER } from '../src/reader-client.ts';

const servers: http.Server[] = [];
after(() => { for (const s of servers) s.close(); });
async function serve(handler: http.RequestListener): Promise<number> {
  const s = http.createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return (s.address() as AddressInfo).port;
}
const names = (map: Record<string, string>) => {
  const calls: string[] = [];
  const resolve = (host: string, _o: unknown, cb: (e: NodeJS.ErrnoException | null, a: Array<{ address: string; family: number }>) => void) => {
    calls.push(host);
    const a = map[host];
    a ? cb(null, [{ address: a, family: a.includes(':') ? 6 : 4 }]) : cb(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), []);
  };
  return { resolve, calls };
};
const as = (kinds: Record<string, AddressKind>) => (ip: string) => kinds[ip] ?? classifyAddress(ip);
const refusal = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: unknown) => e instanceof ReaderRefusal && e.code === code, code);
};

test('addresses: never / private / public', () => {
  const table: Record<string, AddressKind> = {
    '127.0.0.1': 'blocked', '0.0.0.0': 'blocked', '169.254.169.254': 'blocked', '224.0.0.1': 'blocked', '255.255.255.255': 'blocked',
    '::1': 'blocked', '::': 'blocked', 'fe80::1': 'blocked', 'fd00:ec2::254': 'blocked', '::ffff:127.0.0.1': 'blocked', 'nope': 'blocked',
    '10.1.2.3': 'private', '172.20.0.1': 'private', '192.168.1.1': 'private', '100.64.0.1': 'private', 'fc00::1': 'private', '::ffff:10.0.0.1': 'private',
    '8.8.8.8': 'public', '172.32.0.1': 'public', '2606:4700::1111': 'public', '[2606:4700::1111]': 'public',
  };
  for (const [ip, kind] of Object.entries(table)) assert.equal(classifyAddress(ip), kind, ip);
});

test('protection 2: what is never read is refused before any connection', async () => {
  const read = createLocalReader();
  await refusal(read('http://127.0.0.1:9/'), 'DESTINATION_BLOCKED');
  await refusal(read('http://[::1]:9/'), 'DESTINATION_BLOCKED');
  await refusal(read('http://169.254.169.254/latest/meta-data/'), 'DESTINATION_BLOCKED');
  await refusal(read('http://localhost/'), 'DESTINATION_BLOCKED');
  await refusal(read('http://app.localhost/'), 'DESTINATION_BLOCKED');
  await refusal(read('file:///etc/passwd'), 'DESTINATION_SCHEME');
  await refusal(read('http://user:pw@example.test/'), 'DESTINATION_CREDENTIALS');
});

test('protection 2: a private network is read only when allowPrivate is on', async () => {
  let hits = 0;
  const port = await serve((_q, r) => { hits += 1; r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>router</title>'); });
  const { resolve } = names({ 'router.test': '127.0.0.1' });
  const classify = as({ '127.0.0.1': 'private' });
  await refusal(createLocalReader({ resolve, classify })(`http://router.test:${port}/admin`), 'DESTINATION_PRIVATE');
  assert.equal(hits, 0, 'refused before connecting');
  const page = await createLocalReader({ resolve, classify, allowPrivate: true })(`http://router.test:${port}/admin`);
  assert.deepEqual([page.status, page.body, hits], [200, '<title>router</title>', 1]);
});

test('one resolution per connection: the address checked is the address connected to (no DNS rebinding gap)', async () => {
  const port = await serve((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('ok'); });
  const { resolve, calls } = names({ 'site.test': '127.0.0.1' });
  const page = await createLocalReader({ resolve, classify: as({ '127.0.0.1': 'public' }) })(`http://site.test:${port}/`);
  assert.equal(page.body, 'ok');
  assert.deepEqual(calls, ['site.test'], 'resolved once, inside the connection');
  // a name that resolves to two addresses, one of them forbidden, is refused as a whole
  const two = (h: string, _o: unknown, cb: (e: null, a: Array<{ address: string; family: number }>) => void) =>
    cb(null, [{ address: '127.0.0.1', family: 4 }, { address: '169.254.169.254', family: 4 }]);
  await refusal(createLocalReader({ resolve: two, classify: as({ '127.0.0.1': 'public' }) })(`http://mixed.test:${port}/`), 'DESTINATION_BLOCKED');
});

test('every redirect is checked again: into metadata or a private network is refused', async () => {
  const port = await serve((q, r) => {
    if (q.url === '/to-metadata') { r.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); return r.end(); }
    if (q.url === '/to-lan') { r.writeHead(301, { location: 'http://lan.test/' }); return r.end(); }
    if (q.url === '/loop') { r.writeHead(302, { location: '/loop' }); return r.end(); }
    if (q.url === '/to-page') { r.writeHead(302, { location: '/page' }); return r.end(); }
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end('<a href="/x">x</a>');
  });
  const { resolve } = names({ 'site.test': '127.0.0.1', 'lan.test': '10.0.0.5' });
  const read = createLocalReader({ resolve, classify: as({ '127.0.0.1': 'public' }) });
  await refusal(read(`http://site.test:${port}/to-metadata`), 'DESTINATION_BLOCKED');
  await refusal(read(`http://site.test:${port}/to-lan`), 'DESTINATION_PRIVATE');
  await refusal(read(`http://site.test:${port}/loop`), 'TOO_MANY_REDIRECTS');
  const page = await read(`http://site.test:${port}/to-page`);
  assert.deepEqual([page.status, page.finalUrl], [200, `http://site.test:${port}/page`]);
});

test('only text is returned, at most maxBytes, within timeoutMs; no cookies or credentials are sent', async () => {
  let seen: http.IncomingHttpHeaders = {};
  const port = await serve((q, r) => {
    seen = q.headers;
    if (q.url === '/img') { r.writeHead(200, { 'content-type': 'image/png' }); return r.end(Buffer.alloc(100)); }
    if (q.url === '/big') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('a'.repeat(5000)); }
    if (q.url === '/slow') return; // never answers
    r.writeHead(200, { 'content-type': 'text/plain' }); r.end('hello');
  });
  const { resolve } = names({ 'site.test': '127.0.0.1' });
  const read = createLocalReader({ resolve, classify: as({ '127.0.0.1': 'public' }), maxBytes: 1000, timeoutMs: 300 });
  assert.deepEqual(await read(`http://site.test:${port}/img`).then((p) => [p.status, p.body, p.contentType]), [200, '', 'image/png']);
  assert.ok(((await read(`http://site.test:${port}/big`)).body ?? '').length <= 1000);
  assert.equal((await read(`http://site.test:${port}/`)).body, 'hello');
  assert.equal(seen.cookie, undefined); assert.equal(seen.authorization, undefined);
  assert.equal(seen['user-agent'], 'this.url local reader');
  await refusal(read(`http://site.test:${port}/slow`), 'TIMEOUT');
});

// --- protection 1: only your own interface may ask the reader over HTTP -------------------------------------------

async function handlerServer(opts: Parameters<typeof readerHandler>[0] = {}) {
  const asked: string[] = [];
  const h = readerHandler({
    fetchPage: async (href) => {
      asked.push(href);
      if (href.includes('169.254')) throw new ReaderRefusal('DESTINATION_BLOCKED', 'never read');
      return { status: 200, contentType: 'text/html', body: '<title>t</title>', finalUrl: href };
    },
    ...opts,
  });
  const port = await serve((q, r) => { void h(q, r); });
  return { port, asked };
}
function ask(port: number, path: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>((resolveP, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let b = ''; res.on('data', (c) => (b += c));
      res.on('end', () => resolveP({ status: res.statusCode!, headers: res.headers, json: b ? JSON.parse(b) : null }));
    });
    req.on('error', reject); req.end();
  });
}

test('protection 1: the reader answers only its own interface', async () => {
  const { port, asked } = await handlerServer({ origins: ['http://localhost:5176'] });
  const ok = { [READER_HEADER]: '1', host: `localhost:${port}` };
  const path = '/url/read?url=' + encodeURIComponent('https://example.org/a');

  const good = await ask(port, path, ok);
  assert.deepEqual([good.status, good.json.body], [200, '<title>t</title>']);

  // a page from another site: no custom header (it cannot send one without a preflight)
  assert.equal((await ask(port, path, { host: `localhost:${port}` })).json.code, 'HEADER');
  // the browser says it is cross-site / from another origin
  assert.equal((await ask(port, path, { ...ok, 'sec-fetch-site': 'cross-site' })).json.code, 'ORIGIN');
  assert.equal((await ask(port, path, { ...ok, origin: 'https://evil.example' })).json.code, 'ORIGIN');
  // DNS rebinding against the reader itself: a hostile name pointed at 127.0.0.1 carries its own Host
  assert.equal((await ask(port, path, { ...ok, host: `evil.example:${port}` })).json.code, 'HOST');
  // a listed origin (your own UI on another local port) may ask
  assert.equal((await ask(port, path, { ...ok, origin: 'http://localhost:5176', 'sec-fetch-site': 'same-site' })).status, 200);
  // preflight is never approved; no CORS header is ever sent
  const pre = await ask(port, path, { host: `localhost:${port}`, origin: 'https://evil.example', 'access-control-request-method': 'GET' }, 'OPTIONS');
  assert.equal(pre.status, 405);
  assert.equal(good.headers['access-control-allow-origin'], undefined);
  assert.equal(pre.headers['access-control-allow-origin'], undefined);

  assert.deepEqual(asked, ['https://example.org/a', 'https://example.org/a'], 'only the two allowed requests reached the reader');
});

test('the handler passes refusals through as 403 with their code, and leaves other paths alone', async () => {
  const { port } = await handlerServer();
  const r = await ask(port, '/url/read?url=' + encodeURIComponent('http://169.254.169.254/'), { [READER_HEADER]: '1', host: `127.0.0.1:${port}` });
  assert.deepEqual([r.status, r.json.code], [403, 'DESTINATION_BLOCKED']);
  assert.equal((await ask(port, '/other', { [READER_HEADER]: '1', host: `127.0.0.1:${port}` })).status, 404);
});
