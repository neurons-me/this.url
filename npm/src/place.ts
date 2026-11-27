// place.ts -- a URL, declared: the structured place is the source of truth, `href` its exact serialization.
// Design: ../../docs/URL-DOM.md §1.
//
//   place(input)        -> Place  (input kept as received; href = the WHATWG-normalized URL)
//   formatPlace(place)  -> href   (exactly; formatPlace(place(x)) === place(x).href for every accepted x)
//   alterEgo(place)     -> 'me://host/seg["seg"]'  (a lossy PROJECTION: see below)
//   alterEgoTarget(p)   -> 'me://host:read/seg…'    (the same, as an NRP target: cleaker's parser requires :operation)
//   readAlterEgo(me)    -> { host, op, segments }   (recovers the segments the writer was given; reads both forms)
//
// Exactness rules:
//   * path segments, query parts and the fragment are kept RAW, as they appear in `href` (percent-escapes untouched:
//     `a%2Fb` is one segment, never `a/b`; `%41` stays `%41`). Decoded views are separate functions.
//   * the query is an ordered list of parts: repeated names, their order, `a&&b`, `a=` vs `a` all survive.
//   * `null` vs empty is kept: no `?` is query null, a bare `?` is []; no `#` is fragment null, a bare `#` is ''.
//
// The alter ego is a projection, not an identity: different URLs (another scheme, port, query, fragment, `/a/` vs `/a`)
// project to the same `me://` string. Never use it as an index key or to rebuild a URL; the exact URL is `href`.

export type QueryPart = { name: string; value: string | null };

export type Place = {
  /** The text this place was made from, exactly as received. */
  input: string;
  /** The WHATWG-normalized URL: the exact serialization of everything below. */
  href: string;
  /** 'https', 'http', 'file', … (no colon). */
  scheme: string;
  /** Host as in the URL, port included ('' for a file). */
  host: string;
  /** Raw path segments, as in href ('/wiki/Pastor_alem%C3%A1n' -> ['wiki', 'Pastor_alem%C3%A1n']; '/' -> ['']). */
  path: string[];
  /** Raw query parts in order; null when there is no '?'. */
  query: QueryPart[] | null;
  /** Raw fragment without '#'; null when there is no '#'. */
  fragment: string | null;
};

export class PlaceError extends Error {
  readonly input: string;
  constructor(message: string, input: string) {
    super(message);
    this.input = input;
  }
}

const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'file:']);

/** A URL, declared. Throws PlaceError for what is not a place (not a URL, another scheme, credentials in it). */
export function place(input: string): Place {
  const text = String(input ?? '');
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    throw new PlaceError('not a URL', text);
  }
  if (!ALLOWED_SCHEMES.has(u.protocol)) throw new PlaceError(`scheme ${u.protocol} is not a place`, text);
  if (u.username || u.password) throw new PlaceError('a URL with credentials is not a place', text);
  const href = u.href;
  const prefix = `${u.protocol}//${u.host}`;
  if (!href.startsWith(prefix)) throw new PlaceError('unexpected URL shape', text);
  let rest = href.slice(prefix.length);
  // In a normalized href '#' and '?' appear raw only as delimiters (inside parts they are escaped).
  let fragment: string | null = null;
  const hashAt = rest.indexOf('#');
  if (hashAt >= 0) { fragment = rest.slice(hashAt + 1); rest = rest.slice(0, hashAt); }
  let query: QueryPart[] | null = null;
  const queryAt = rest.indexOf('?');
  if (queryAt >= 0) { query = splitQuery(rest.slice(queryAt + 1)); rest = rest.slice(0, queryAt); }
  const path = rest === '' ? [] : rest.replace(/^\//, '').split('/');
  const out: Place = { input: text, href, scheme: u.protocol.slice(0, -1), host: u.host, path, query, fragment };
  if (formatPlace(out) !== href) throw new PlaceError('place does not serialize back to its href', text); // contract guard
  return out;
}

function splitQuery(raw: string): QueryPart[] {
  if (raw === '') return [];
  return raw.split('&').map((part) => {
    const eq = part.indexOf('=');
    return eq < 0 ? { name: part, value: null } : { name: part.slice(0, eq), value: part.slice(eq + 1) };
  });
}

/** The exact href of a place, rebuilt from its parts. */
export function formatPlace(p: Pick<Place, 'scheme' | 'host' | 'path' | 'query' | 'fragment'>): string {
  const path = p.path.length ? `/${p.path.join('/')}` : '';
  const query = p.query === null ? '' : `?${p.query.map((q) => (q.value === null ? q.name : `${q.name}=${q.value}`)).join('&')}`;
  const fragment = p.fragment === null ? '' : `#${p.fragment}`;
  return `${p.scheme}://${p.host}${path}${query}${fragment}`;
}

/** Decoded text of a raw part, for reading only ('Pastor_alem%C3%A1n' -> 'Pastor_alemán'); malformed escapes stay. */
export function decodePart(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** The query as decoded [name, value] pairs, in order, repeats included (`+` is a space, as forms send it). */
export function queryEntries(p: Pick<Place, 'query'>): Array<[string, string | null]> {
  const dec = (s: string) => decodePart(s.replace(/\+/g, ' '));
  return (p.query ?? []).map((q) => [dec(q.name), q.value === null ? null : dec(q.value)]);
}

// ── the me:// alter ego (a projection) ───────────────────────────────────────────────────────────────────────────────

const PLAIN_SEGMENT = /^[A-Za-z0-9_-]+$/;

/** A segment as an alter-ego key: plain when it is a plain identifier, else a quoted bracket key with escapes. */
export function writeSegment(text: string): string {
  // `_` alone is the root in the target form (`me://host:read/_`, as the monad writes it): a real `_` segment is quoted.
  if (PLAIN_SEGMENT.test(text) && text !== '_') return text;
  // `\` and `"` are escaped; `[` `]` are written as [ / ] because the GUI tokenizer counts brackets even
  // inside quotes; control characters as \uXXXX. Everything else (accents, '.', '/', '%', spaces) stays as is.
  const body = text.replace(/[\\"[\]\u0000-\u001f\u007f]/g, (c) =>
    c === '\\' ? '\\\\' : c === '"' ? '\\"' : `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
  return `["${body}"]`;
}

/**
 * `me://<hostname>/<seg>.<seg>["<seg>"]` -- the page's node for navigating inside .me. Port, scheme, query and
 * fragment are not in it (a port is transport, not namespace); empty segments ('/a/' trailing) are dropped.
 */
export function alterEgo(p: Pick<Place, 'host' | 'path'>): string {
  const hostname = p.host.replace(/:\d+$/, '').toLowerCase();
  const segs = p.path.map(decodePart).filter((s) => s !== '');
  if (!segs.length) return `me://${hostname}`;
  let out = '';
  segs.forEach((s, i) => {
    const w = writeSegment(s);
    out += w.startsWith('[') ? w : i === 0 ? w : `.${w}`;
  });
  return `me://${hostname}/${out}`;
}

/**
 * The alter ego as an NRP target, `me://<hostname>:<op>/<path>`: cleaker's parseTarget requires the operation
 * (grammar `namespace[context]:operation/path`); GUI's parseNRPExpression accepts both. Same projection, same segments.
 */
export function alterEgoTarget(p: Pick<Place, 'host' | 'path'>, op = 'read'): string {
  if (!/^[a-z]+$/.test(op)) throw new PlaceError(`bad operation ${op}`, op);
  const address = alterEgo(p).slice(5);
  const slash = address.indexOf('/');
  // the root has no path; cleaker requires one, and the monad writes the root as `_`
  return slash < 0 ? `me://${address}:${op}/_` : `me://${address.slice(0, slash)}:${op}${address.slice(slash)}`;
}

/** Reads an alter ego (address or target form) back into its host, operation and segments. */
export function readAlterEgo(me: string): { host: string; op: string | null; segments: string[] } {
  const s = String(me ?? '');
  if (!s.startsWith('me://')) throw new PlaceError('not a me:// alter ego', s);
  const body = s.slice(5);
  const slash = body.indexOf('/');
  const authority = slash < 0 ? body : body.slice(0, slash);
  // an IPv6 host is bracketed and full of ':' -- the operation, if any, comes after its ']'
  const hostEnd = authority.startsWith('[') ? authority.indexOf(']') + 1 : 0;
  if (authority.startsWith('[') && hostEnd === 0) throw new PlaceError('unterminated IPv6 host', s);
  const colon = authority.indexOf(':', hostEnd);
  const host = colon < 0 ? authority : authority.slice(0, colon);
  const op = colon < 0 ? null : authority.slice(colon + 1);
  if (op !== null && !/^[a-z]+$/.test(op)) throw new PlaceError(`bad operation ${op}`, s);
  const rawPath = slash < 0 ? '' : body.slice(slash + 1);
  const pathText = rawPath === '_' ? '' : rawPath; // `_` alone: the root (target form)
  const segments: string[] = [];
  let i = 0;
  while (i < pathText.length) {
    if (pathText[i] === '.') { i += 1; continue; }
    if (pathText.startsWith('["', i)) {
      let j = i + 2;
      let text = '';
      while (j < pathText.length && pathText[j] !== '"') {
        if (pathText[j] === '\\') {
          const n = pathText[j + 1];
          if (n === '\\' || n === '"') { text += n; j += 2; continue; }
          if (n === 'u' && /^[0-9A-Fa-f]{4}$/.test(pathText.slice(j + 2, j + 6))) {
            text += String.fromCharCode(parseInt(pathText.slice(j + 2, j + 6), 16)); j += 6; continue;
          }
          throw new PlaceError(`bad escape at ${j}`, s);
        }
        text += pathText[j]; j += 1;
      }
      if (!pathText.startsWith('"]', j)) throw new PlaceError(`unterminated key at ${i}`, s);
      segments.push(text);
      i = j + 2;
      continue;
    }
    let j = i;
    while (j < pathText.length && /[A-Za-z0-9_-]/.test(pathText[j])) j += 1;
    if (j === i) throw new PlaceError(`unexpected '${pathText[i]}' at ${i}`, s);
    segments.push(pathText.slice(i, j));
    i = j;
  }
  return { host, op, segments };
}
