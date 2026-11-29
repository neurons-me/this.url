// walk.ts -- follow links you choose, written with .me's own selector grammar (src/selector.ts).
//
//   await walk('https://es.wikipedia.org/wiki/Pastor_alemán', 'links[text == "Alemania"].links[1..3]', { fetchPage })
//
// Each `.links[...]` is one step down: from every page reached so far, take ITS links that match, and read them.
// Depth is the number of steps in the expression -- no global depth: you go down only where you say.
//
// A page's links are numbered 1..n in document order (distinct target pages, links to the page itself left out), and
// each one can be filtered by these fields:
//   href   the exact link (fragment included)        text   the link's text
//   host   e.g. "es.wikipedia.org"                    path   the decoded path, e.g. "/wiki/Alemania"
//
// Reading is explicit and lives HERE, never in a .me read: evaluating a path in .me must not reach the network.
// maxPages (default 25) caps what one walk may read; past it, pages stay `pending` and `truncated` is true.
import { place, decodePart } from './place.ts';
import { newGraphState, pageKey, readPageInto, type FetchPage, type LinkEdge, type PageGraph } from './crawl.ts';
import { compareValues, parseLiteralOrField, parseLogicalFilterExpression, parseSelectorKeys, parseSelectorSegment } from './selector.ts';

export class WalkError extends Error {
  constructor(message: string) { super(message); this.name = 'WalkError'; }
}

export type WalkStep =
  | { kind: 'all' }
  | { kind: 'keys'; keys: string[] }
  | { kind: 'filter'; expr: string };

export type WalkOptions = { fetchPage: FetchPage; maxPages?: number; signal?: AbortSignal };

export type WalkResult = PageGraph & {
  /** The pages the last step arrived at, in order. */
  reached: string[];
  /** How many pages each step arrived at. */
  steps: Array<{ text: string; reached: number }>;
  /** true when maxPages stopped the walk before it read everything it was asked to. */
  truncated: boolean;
  /** The path itself: levels[0] = [root], levels[i] = the pages step i arrived at. */
  levels: string[][];
  /** Exactly the links each step followed (step is 1-based), not every link between those pages. */
  followed: Array<LinkEdge & { step: number }>;
};

export type LinkFields = { href: string; text: string; host: string; path: string };

/** Splits `links[a].links[b]` at dots outside brackets and quotes. */
function segments(expr: string): string[] {
  const out: string[] = [];
  let cur = '', depth = 0, quote: string | null = null;
  for (const ch of expr) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[') depth += 1;
    if (ch === ']') depth -= 1;
    if (ch === '.' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (quote || depth !== 0) throw new WalkError(`unbalanced brackets or quotes in "${expr}"`);
  out.push(cur.trim());
  return out;
}

/** The steps of a walk expression; throws WalkError on anything outside the grammar (nothing is guessed). */
export function parseWalk(expr: string): Array<WalkStep & { text: string }> {
  const s = String(expr ?? '').trim();
  if (!s) throw new WalkError('empty walk: write links, links[1..5], links[host == "…"]…');
  return segments(s).map((text) => {
    if (text === 'links') return { kind: 'all', text };
    const sel = parseSelectorSegment(text);
    if (!sel || sel.base !== 'links') throw new WalkError(`"${text}": each step is links or links[selector]`);
    if (sel.selector === 'i') return { kind: 'all', text };
    const keys = parseSelectorKeys(sel.selector);
    if (keys) return { kind: 'keys', keys, text };
    if (/=>/.test(sel.selector)) throw new WalkError(`"${text}": a transform selects nothing to follow`);
    const parsed = parseLogicalFilterExpression(sel.selector);
    if (!parsed) throw new WalkError(`"${text}": not a range, a key list or a filter`);
    const unknown = parsed.clauses.map((c) => c.left).find((f) => !FIELDS.includes(f as keyof LinkFields));
    if (unknown) throw new WalkError(`"${text}": a link has ${FIELDS.join(', ')} -- not "${unknown}"`);
    return { kind: 'filter', expr: sel.selector, text };
  });
}

const FIELDS: Array<keyof LinkFields> = ['href', 'text', 'host', 'path'];

export function linkFields(e: LinkEdge): LinkFields {
  const p = place(e.href);
  return { href: e.href, text: e.text ?? '', host: p.host, path: '/' + p.path.map(decodePart).join('/') };
}

/** Same evaluation as this.me's evaluateLogicalFilterForScope: clauses left to right, a missing side is false. */
function matches(fields: LinkFields, expr: string): boolean {
  const parsed = parseLogicalFilterExpression(expr)!;
  const clause = (c: (typeof parsed.clauses)[number]) => {
    const left = (fields as any)[c.left];
    if (left === undefined || left === null) return false;
    const r = parseLiteralOrField(c.right);
    const right = r.kind === 'literal' ? r.value : (fields as any)[r.name];
    if (right === undefined || right === null) return false;
    return compareValues(left, c.op, right);
  };
  let acc = clause(parsed.clauses[0]);
  for (let i = 1; i < parsed.clauses.length; i++) {
    const v = clause(parsed.clauses[i]);
    acc = parsed.ops[i - 1] === '&&' ? acc && v : acc || v;
  }
  return acc;
}

/** Which of a page's links a step takes. */
export function select(links: LinkEdge[], step: WalkStep): LinkEdge[] {
  if (step.kind === 'all') return links;
  // keys are 1-based positions; anything else (a name, 0, -1) selects nothing
  if (step.kind === 'keys') return step.keys.map((k) => (/^[1-9]\d*$/.test(k) ? links[Number(k) - 1] : undefined)).filter((e): e is LinkEdge => !!e);
  return links.filter((e) => matches(linkFields(e), step.expr));
}

/** Reads `start`, then follows the links each step of `expression` selects, reading the pages it arrives at. */
export async function walk(start: string, expression: string, options: WalkOptions): Promise<WalkResult> {
  const { fetchPage, maxPages = 25, signal } = options;
  const steps = parseWalk(expression);
  const startPlace = place(start);
  const root = pageKey(startPlace);
  const state = newGraphState(startPlace);
  let truncated = false;
  const readAll = async (keys: string[]) => {
    for (const key of keys) {
      if (signal?.aborted) return;
      const node = state.nodes.get(key)!;
      if (node.status !== 'pending') continue; // already read on an earlier step
      if (state.read >= maxPages) { truncated = true; return; }
      await readPageInto(state, key, fetchPage, signal);
    }
  };
  await readAll([root]);
  let frontier = [root];
  const done: WalkResult['steps'] = [];
  const levels: string[][] = [[root]];
  const followed: WalkResult['followed'] = [];
  for (const [i, step] of steps.entries()) {
    const next: string[] = [];
    const seen = new Set<string>();
    for (const key of frontier) {
      for (const e of select(state.linksOf.get(key) ?? [], step)) {
        followed.push({ ...e, step: i + 1 });
        if (!seen.has(e.to)) { seen.add(e.to); next.push(e.to); }
      }
    }
    levels.push(next);
    await readAll(next);
    done.push({ text: step.text, reached: next.length });
    frontier = next;
    if (signal?.aborted) break;
  }
  return { root, nodes: [...state.nodes.values()], edges: state.edges, reached: frontier, steps: done, truncated, levels, followed };
}
