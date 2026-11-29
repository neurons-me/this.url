// crawl.ts -- a page and its links, as a graph of declared places (docs/en/URL-and-DOM.md).
//
//   const graph = await crawl('https://es.wikipedia.org/wiki/Pastor_alemán', { fetchPage, depth: 1, maxPages: 30 });
//   graph.nodes   -> [{ key, place, depth, status, title }]   each page declared with place()
//   graph.edges   -> [{ from, to, text }]                      "from links to to", by page key
//
// Nothing here reaches the network by itself: `fetchPage` is given (a browser cannot read other sites; a server can,
// with its own guard). Nothing is written to disk, nothing is downloaded but the pages asked for.
//
// Links are resolved against the page's own URL (and its <base href>), so `/wiki/Algo` and `../x` become the exact
// addresses a browser would open. A page's identity is its href without the fragment: `a#x` and `a#y` are one page
// (the fragment is a place INSIDE it -- this.DOM's job), so the edge keeps the fragment but the node does not.
import { place, type Place } from './place.ts';

export type FetchedPage = {
  /** HTTP status (0 when the fetch itself failed). */
  status: number;
  /** content-type header, if any. */
  contentType?: string | null;
  /** the body as text (only read for HTML). */
  body?: string;
  /** the URL after redirects, if the fetcher knows it. */
  finalUrl?: string;
};

export type FetchPage = (href: string, signal?: AbortSignal) => Promise<FetchedPage>;

export type PageNode = {
  /** The page's identity: its href without the fragment. */
  key: string;
  place: Place;
  /** How many links away from the start (0 = the start). */
  depth: number;
  /** ok: read and parsed; pending: found but not read (limits); skipped: not HTML; error: could not be read. */
  status: 'ok' | 'pending' | 'skipped' | 'error';
  title?: string | null;
  httpStatus?: number;
  error?: string;
};

export type LinkEdge = { from: string; to: string; /** the exact link, fragment included */ href: string; text?: string };

export type PageGraph = { root: string; nodes: PageNode[]; edges: LinkEdge[] };

export type CrawlOptions = {
  fetchPage: FetchPage;
  /** How many links deep to READ pages (0 = only the start; its links still appear as pending nodes). Default 0. */
  depth?: number;
  /** Most pages to read. Default 25. */
  maxPages?: number;
  /** Only follow links on the start page's host. Default false (links elsewhere appear, as pending nodes). */
  sameHost?: boolean;
  signal?: AbortSignal;
};

/** The page's links, resolved against its URL (and <base href>): exact hrefs, http(s) only, in document order. */
export function linksOf(html: string, pageUrl: string): Array<{ href: string; text: string }> {
  const base = resolveBase(html, pageUrl);
  const out: Array<{ href: string; text: string }> = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const raw = attr(m[1], 'href');
    if (raw === null) continue;
    let resolved: URL;
    try { resolved = new URL(decodeEntities(raw.trim()), base); } catch { continue; }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue; // never javascript:, mailto:, data:
    let p: Place;
    try { p = place(resolved.href); } catch { continue; }
    out.push({ href: p.href, text: textOf(m[2]) });
  }
  return out;
}

/** The page's <title>, as text. */
export function titleOf(html: string): string | null {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  return m ? textOf(m[1]) || null : null;
}

function resolveBase(html: string, pageUrl: string): string {
  const m = /<base\b([^>]*)>/i.exec(html);
  const href = m ? attr(m[1], 'href') : null;
  if (href) { try { return new URL(decodeEntities(href.trim()), pageUrl).href; } catch { /* ignore a bad base */ } }
  return pageUrl;
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

function textOf(html: string): string {
  return decodeEntities(html.replace(/<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** A graph being built: shared by crawl() and walk() so both read a page the same way. @internal */
export type GraphState = {
  nodes: Map<string, PageNode>;
  edges: LinkEdge[];
  seenEdge: Set<string>;
  /** Each read page's links: distinct target pages, document order (self-links left out). */
  linksOf: Map<string, LinkEdge[]>;
  read: number;
};

export const pageKey = (p: Place) => p.href.replace(/#.*$/, '');

export function newGraphState(root: Place): GraphState {
  const key = pageKey(root);
  return { nodes: new Map([[key, { key, place: root, depth: 0, status: 'pending' }]]), edges: [], seenEdge: new Set(), linksOf: new Map(), read: 0 };
}

/** Reads one page into the graph: its status and title, an edge and a (pending) node for each page it links to. @internal */
export async function readPageInto(state: GraphState, key: string, fetchPage: FetchPage, signal?: AbortSignal): Promise<void> {
  const node = state.nodes.get(key)!;
  state.read += 1;
  let page: FetchedPage;
  try {
    page = await fetchPage(key, signal);
  } catch (e) {
    node.status = 'error';
    node.error = e instanceof Error ? e.message : String(e);
    return;
  }
  node.httpStatus = page.status;
  if (page.status < 200 || page.status >= 300) { node.status = 'error'; node.error = `HTTP ${page.status}`; return; }
  if (page.contentType && !/html/i.test(page.contentType)) { node.status = 'skipped'; return; }
  const html = page.body ?? '';
  node.status = 'ok';
  node.title = titleOf(html);
  const own: LinkEdge[] = [];
  for (const link of linksOf(html, page.finalUrl || key)) {
    const toKey = pageKey(place(link.href));
    if (toKey === key) continue; // a link to a place inside this same page (#section): this.DOM's, not an edge
    const edgeId = `${key} ${toKey}`;
    if (state.seenEdge.has(edgeId)) continue;
    state.seenEdge.add(edgeId);
    const edge: LinkEdge = { from: key, to: toKey, href: link.href, text: link.text || undefined };
    state.edges.push(edge); own.push(edge);
    if (!state.nodes.has(toKey)) state.nodes.set(toKey, { key: toKey, place: place(toKey), depth: node.depth + 1, status: 'pending' });
  }
  state.linksOf.set(key, own);
}

/** Reads `start` and the pages it links to, breadth first, up to `depth` and `maxPages`; returns the graph. */
export async function crawl(start: string, options: CrawlOptions): Promise<PageGraph> {
  const { fetchPage, depth = 0, maxPages = 25, sameHost = false, signal } = options;
  const startPlace = place(start);
  const state = newGraphState(startPlace);
  const root = pageKey(startPlace);
  const queue: string[] = [root];
  const queued = new Set(queue);
  while (queue.length) {
    if (signal?.aborted) break;
    const key = queue.shift()!;
    const node = state.nodes.get(key)!;
    if (node.depth > depth || state.read >= maxPages) continue;
    if (sameHost && node.place.host !== startPlace.host && key !== root) continue;
    await readPageInto(state, key, fetchPage, signal);
    for (const e of state.linksOf.get(key) ?? []) if (!queued.has(e.to)) { queued.add(e.to); queue.push(e.to); }
  }
  return { root, nodes: [...state.nodes.values()], edges: state.edges };
}
