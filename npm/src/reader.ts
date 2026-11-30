// reader.ts -- the LOCAL page reader: your own machine reads a page for you (Node; no CORS outside a browser).
//
//   import { createLocalReader } from 'this.url/reader';
//   const fetchPage = createLocalReader();                 // public addresses only
//   const graph = await crawl('https://es.wikipedia.org/wiki/Perro', { fetchPage });
//
// .me is user-centric: it runs and resolves on your machine, so pages are read here, with your connection -- never by a
// namespace's server on your behalf. Reading for yourself still needs one guard, because what you open is often a link
// someone else wrote (a shared page, a walk expression):
//
//   NO PRIVATE NETWORK UNLESS YOU SAY SO. Loopback, link-local (cloud metadata), unspecified, multicast and reserved
//   addresses are never read. Private networks (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7) are read only with
//   { allowPrivate: true } -- a link to http://192.168.1.1/admin must not quietly read your router.
//
// The check cannot be dodged by DNS rebinding: the name is resolved INSIDE the connection (the socket's own lookup),
// the address is checked there, and the socket connects to exactly that address. Every redirect is a new connection,
// checked again (at most 3). GET only, no cookies or credentials, 8 s, 3 MB, only text bodies are returned.
//
// The other guard -- only your own interface may ask your reader -- belongs to whatever exposes it over HTTP: see
// readerHandler below.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import type { FetchPage, FetchedPage } from './crawl.ts';
import { READER_HEADER } from './reader-client.ts';

export { READER_HEADER };

export type AddressKind = 'public' | 'private' | 'blocked';

function blockList(ranges: Array<[string, number, 'ipv4' | 'ipv6']>): net.BlockList {
  const list = new net.BlockList();
  for (const [addr, prefix, type] of ranges) list.addSubnet(addr, prefix, type);
  return list;
}

const NEVER = blockList([
  ['0.0.0.0', 8, 'ipv4'],        // "this network", unspecified
  ['127.0.0.0', 8, 'ipv4'],      // loopback
  ['169.254.0.0', 16, 'ipv4'],   // link-local, cloud metadata
  ['192.0.0.0', 24, 'ipv4'],     // IETF protocol assignments
  ['192.0.2.0', 24, 'ipv4'],     // documentation
  ['198.18.0.0', 15, 'ipv4'],    // benchmarking
  ['198.51.100.0', 24, 'ipv4'],  // documentation
  ['203.0.113.0', 24, 'ipv4'],   // documentation
  ['224.0.0.0', 4, 'ipv4'],      // multicast
  ['240.0.0.0', 4, 'ipv4'],      // reserved, broadcast
  ['::', 128, 'ipv6'],           // unspecified
  ['::1', 128, 'ipv6'],          // loopback
  ['fe80::', 10, 'ipv6'],        // link-local
  ['ff00::', 8, 'ipv6'],         // multicast
  ['fd00:ec2::', 32, 'ipv6'],    // AWS metadata over IPv6 (inside fc00::/7: never, even when private is allowed)
  ['2001:db8::', 32, 'ipv6'],    // documentation
]);

const PRIVATE = blockList([
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],    // carrier-grade NAT
  ['fc00::', 7, 'ipv6'],         // unique local
]);

/** What an address is, for reading: public, private (your networks), or never to be read. */
export function classifyAddress(address: string): AddressKind {
  let ip = address.replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); // an IPv4 address written as IPv6 is that IPv4 address
  if (mapped) ip = mapped[1];
  const type = net.isIPv4(ip) ? 'ipv4' : net.isIPv6(ip) ? 'ipv6' : null;
  if (!type) return 'blocked';
  if (NEVER.check(ip, type)) return 'blocked';
  if (PRIVATE.check(ip, type)) return 'private';
  return 'public';
}

export class ReaderRefusal extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.name = 'ReaderRefusal'; this.code = code; }
}

type LookupFn = (hostname: string, options: { all: true }, cb: (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void) => void;

export type LocalReaderOptions = {
  /** Read private networks (your LAN). Default false: only you should turn this on, never a link you were sent. */
  allowPrivate?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** For tests: how a name is resolved (default node:dns lookup). */
  resolve?: LookupFn;
  /** For tests: how an address is classified (default classifyAddress). */
  classify?: (address: string) => AddressKind;
};

const DEFAULTS = { timeoutMs: 8000, maxBytes: 3 * 1024 * 1024, maxRedirects: 3, userAgent: 'this.url local reader' };

/** A FetchPage that reads with this machine, refusing what it must not read (see the header). */
export function createLocalReader(options: LocalReaderOptions = {}): FetchPage {
  const o = { ...DEFAULTS, ...options };
  const classify = o.classify ?? classifyAddress;
  const resolve: LookupFn = o.resolve ?? ((host, opts, cb) => dns.lookup(host, opts, cb as never));
  const allowed = (kind: AddressKind) => kind === 'public' || (kind === 'private' && o.allowPrivate === true);
  const refusalFor = (address: string) => {
    const kind = classify(address);
    return allowed(kind) ? null : new ReaderRefusal(kind === 'private' ? 'DESTINATION_PRIVATE' : 'DESTINATION_BLOCKED',
      kind === 'private' ? `${address} is on a private network (allowPrivate is off)` : `${address} is never read`);
  };

  // the socket's own lookup: resolve, check EVERY address, hand the socket only checked addresses -- one resolution, no
  // gap between the check and the connection. Node calls it with { all: true } (happy eyeballs: a list back) or without
  // (one address back); both are answered.
  type Answer = { address: string; family: number };
  const guardedLookup = (hostname: string, opts: { all?: boolean } | number | undefined, cb: (err: Error | null, a?: string | Answer[], f?: number) => void) => {
    const all = typeof opts === 'object' && opts !== null && opts.all === true;
    const answer = (list: Answer[]) => (all ? cb(null, list) : cb(null, list[0].address, list[0].family));
    const host = hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) {
      const refusal = refusalFor(host);
      return refusal ? cb(refusal) : answer([{ address: host, family: net.isIPv6(host) ? 6 : 4 }]);
    }
    resolve(host, { all: true }, (err, addresses) => {
      if (err || !addresses?.length) return cb(new ReaderRefusal('DESTINATION_UNRESOLVABLE', `${host} does not resolve`));
      for (const a of addresses) { const refusal = refusalFor(a.address); if (refusal) return cb(refusal); }
      answer(addresses.map((a) => ({ address: a.address, family: a.family })));
    });
  };

  const once = (url: URL, signal?: AbortSignal) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolveP, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost')) return reject(new ReaderRefusal('DESTINATION_BLOCKED', `${host} is never read`));
    if (net.isIP(host)) { const refusal = refusalFor(host); if (refusal) return reject(refusal); } // a literal skips the socket's lookup
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method: 'GET',
      lookup: guardedLookup as never,
      agent: false, // a fresh socket per request: a pooled one could skip the lookup above
      headers: { 'user-agent': o.userAgent, accept: 'text/html,text/*;q=0.9,*/*;q=0.1' },
      timeout: o.timeoutMs,
    }, (res) => {
      const status = res.statusCode ?? 0;
      const contentType = String(res.headers['content-type'] || '');
      const isText = /^text\//i.test(contentType) || /html/i.test(contentType);
      if ((status >= 300 && status < 400) || !isText) { res.resume(); return resolveP({ status, headers: res.headers, body: '' }); }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > o.maxBytes) { res.destroy(); return; }
        chunks.push(c);
      });
      res.on('close', () => resolveP({ status, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    const onAbort = () => req.destroy(new ReaderRefusal('ABORTED', 'aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => req.destroy(new ReaderRefusal('TIMEOUT', `no answer in ${o.timeoutMs} ms`)));
    req.on('error', (e) => { signal?.removeEventListener('abort', onAbort); reject(e); });
    req.on('close', () => signal?.removeEventListener('abort', onAbort));
    req.end();
  });

  return async (href: string, signal?: AbortSignal): Promise<FetchedPage> => {
    let url: URL;
    try { url = new URL(href); } catch { throw new ReaderRefusal('DESTINATION_SCHEME', 'not a URL'); }
    for (let hop = 0; hop <= o.maxRedirects; hop += 1) {
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ReaderRefusal('DESTINATION_SCHEME', 'only http(s) is read');
      if (url.username || url.password) throw new ReaderRefusal('DESTINATION_CREDENTIALS', 'no credentials in the URL');
      const r = await once(url, signal);
      const location = r.headers.location;
      if (r.status >= 300 && r.status < 400 && location) { url = new URL(String(location), url); continue; }
      return { status: r.status, contentType: String(r.headers['content-type'] || '') || null, body: r.body, finalUrl: url.href };
    }
    throw new ReaderRefusal('TOO_MANY_REDIRECTS', `more than ${o.maxRedirects} redirects`);
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// readerHandler: the reader over HTTP, for YOUR interface only (e.g. a page served by your own monad on localhost).
//
// A reader on localhost can be reached by any site you visit, so a request is answered only when ALL of these hold:
//   * Host is one this reader serves (default localhost / 127.0.0.1 / [::1]): a hostile name re-pointed to 127.0.0.1
//     (DNS rebinding against the reader itself) carries its own name, and is refused;
//   * it carries the header `x-this-url-reader: 1`: a page from another origin cannot add a custom header without a
//     CORS preflight, and this handler approves no preflight (no Access-Control-* headers are ever sent);
//   * if the browser says where it comes from (Origin, Sec-Fetch-Site), that is this same origin or one you listed.
// GET <path>?url=<http(s) URL>  ->  200 { status, contentType, body, finalUrl }  |  4xx/5xx { error, code }

export type ReaderHandlerOptions = LocalReaderOptions & {
  /** The path answered. Default /url/read. */
  path?: string;
  /** Host header values served (hostname or hostname:port). Default localhost, 127.0.0.1, [::1] on any port. */
  hosts?: string[];
  /** Other origins allowed to ask (exact, e.g. "http://localhost:5176"). Default: only the same origin. */
  origins?: string[];
  /** A reader to use instead of createLocalReader(options) (tests). */
  fetchPage?: FetchPage;
};

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export function readerHandler(options: ReaderHandlerOptions = {}) {
  const path = options.path ?? '/url/read';
  const read = options.fetchPage ?? createLocalReader(options);
  const hostOk = (host: string) => {
    const h = host.toLowerCase();
    if (options.hosts) return options.hosts.map((x) => x.toLowerCase()).includes(h) || options.hosts.map((x) => x.toLowerCase()).includes(h.replace(/:\d+$/, ''));
    return LOCAL_HOSTS.includes(h.replace(/:\d+$/, ''));
  };
  const send = (res: http.ServerResponse, code: number, body: unknown) => {
    res.statusCode = code;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(JSON.stringify(body));
  };
  return async (req: http.IncomingMessage, res: http.ServerResponse, next?: () => void) => {
    const host = String(req.headers.host || '');
    const url = new URL(req.url || '/', 'http://reader.invalid');
    if (url.pathname !== path) return next ? next() : send(res, 404, { error: 'not found', code: 'NOT_FOUND' });
    if (req.method !== 'GET') return send(res, 405, { error: 'GET only', code: 'METHOD' });
    if (!hostOk(host)) return send(res, 403, { error: `not served for host ${host || '(none)'}`, code: 'HOST' });
    if (req.headers[READER_HEADER] !== '1') return send(res, 403, { error: `missing ${READER_HEADER}: 1`, code: 'HEADER' });
    const self = `http://${host}`, selfTls = `https://${host}`;
    const origin = req.headers.origin;
    if (origin && origin !== self && origin !== selfTls && !(options.origins ?? []).includes(origin)) {
      return send(res, 403, { error: `origin ${origin} may not use this reader`, code: 'ORIGIN' });
    }
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none' && !(origin && (options.origins ?? []).includes(origin))) {
      return send(res, 403, { error: `a ${site} request may not use this reader`, code: 'ORIGIN' });
    }
    const target = url.searchParams.get('url') || '';
    try {
      send(res, 200, await read(target));
    } catch (e) {
      const code = e instanceof ReaderRefusal ? e.code : 'FETCH_FAILED';
      const status = code.startsWith('DESTINATION_') ? 403 : code === 'TIMEOUT' ? 504 : 502;
      send(res, status, { error: e instanceof Error ? e.message : String(e), code });
    }
  };
}
