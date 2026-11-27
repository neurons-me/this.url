// place.ts -- a URL, declared: the structured place is the source of truth, `href` its exact serialization.
// Design: ../../docs/en/URL-and-DOM.md §1.
//
//   place(input)        -> Place  (input kept as received; href = the WHATWG-normalized URL)
//   formatPlace(place)  -> href   (exactly; formatPlace(place(x)) === place(x).href for every accepted x)
//   (stored in .me as a this.url record: ./record.ts -- the me:// address is the RECORD's, never the external host's)
//
// Exactness rules:
//   * path segments, query parts and the fragment are kept RAW, as they appear in `href` (percent-escapes untouched:
//     `a%2Fb` is one segment, never `a/b`; `%41` stays `%41`). Decoded views are separate functions.
//   * the query is an ordered list of parts: repeated names, their order, `a&&b`, `a=` vs `a` all survive.
//   * `null` vs empty is kept: no `?` is query null, a bare `?` is []; no `#` is fragment null, a bare `#` is ''.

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
