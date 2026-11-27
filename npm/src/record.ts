// record.ts -- a URL stored in .me: the this.url record, its random id and the private href -> id index.
// Design: ../../docs/en/URL-and-DOM.md.
//
// The me:// address is the RECORD's, in the saver's own tree -- never the external host's:
//
//   me://suign.cleaker.me:read/web.pages.page_<id>   --resolve-->   { type: "this.url", version: 1, href, … }   --href-->   https://…
//
//   * identity: a random opaque id (`page_<32 hex>`): stable if the record's URL is updated, says nothing about when it
//     was made, and cannot be guessed from the href.
//   * deduplication: a private index `web.index.h_<sha256(href)>` -> id, readable by the same audience as the records.
//     Saving the same href again reuses its record; a duplicate is explicit (`{ duplicate: true }`).
//   * equality, for now: only identical normalized hrefs are the same place. Another revision, query or fragment is
//     another place; equivalences (dropping parameters, `/index.html`) are a later, explicit policy.
//   * the record stores text only. `href` is the truth; the other fields are derived from it and checked on every read
//     (a record whose fields disagree with its href is refused, not repaired).
import { place, type Place } from './place.ts';

export const RECORD_TYPE = 'this.url';
export const RECORD_VERSION = 1;
export const PAGES_BRANCH = 'web.pages';
export const INDEX_BRANCH = 'web.index';

export type UrlRecord = {
  type: typeof RECORD_TYPE;
  version: typeof RECORD_VERSION;
  /** The exact, normalized URL: the source of truth. */
  href: string;
  scheme: string;
  /** host[:port] */
  host: string;
  /** '/a/b' ('' never: a normalized URL always has at least '/'). */
  pathname: string;
  /** '' when there is no '?', '?' for an empty one, else '?…' exactly as in href. */
  search: string;
  /** '' when there is no '#', '#' for an empty one, else '#…' exactly as in href. */
  hash: string;
};

export class RecordError extends Error {}

/** The record for a place: text fields only, all derived from href. */
export function declareUrl(p: Place): UrlRecord {
  return {
    type: RECORD_TYPE,
    version: RECORD_VERSION,
    href: p.href,
    scheme: p.scheme,
    host: p.host,
    pathname: p.path.length ? `/${p.path.join('/')}` : '',
    search: p.query === null ? '' : `?${p.query.map((q) => (q.value === null ? q.name : `${q.name}=${q.value}`)).join('&')}`,
    hash: p.fragment === null ? '' : `#${p.fragment}`,
  };
}

/** A stored record back to its place, after checking every derived field against its href. */
export function readUrlRecord(value: unknown): Place {
  if (!value || typeof value !== 'object') throw new RecordError('not a this.url record');
  const r = value as Record<string, unknown>;
  if (r.type !== RECORD_TYPE) throw new RecordError(`not a this.url record (type ${String(r.type)})`);
  if (r.version !== RECORD_VERSION) throw new RecordError(`unsupported this.url record version ${String(r.version)}`);
  if (typeof r.href !== 'string') throw new RecordError('record has no href');
  const p = place(r.href);
  if (p.href !== r.href) throw new RecordError('record href is not normalized');
  const expected = declareUrl(p);
  for (const key of ['scheme', 'host', 'pathname', 'search', 'hash'] as const) {
    if (r[key] !== expected[key]) throw new RecordError(`record field ${key} disagrees with its href`);
  }
  return p;
}

/** A new random opaque record id. */
export function newRecordId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `page_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The dedup index key of a normalized href (only identical hrefs share it). */
export async function indexKey(href: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(href));
  return `h_${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** How a record is read from and written to a tree: the caller's own .me transport. */
export type RecordIO = {
  read(path: string): Promise<unknown>;
  write(path: string, value: unknown): Promise<void>;
};

/**
 * Saves a URL in the tree: reuses the record already indexed for that exact href, or creates one with a random id and
 * indexes it. `{ duplicate: true }` always creates a new record (the index keeps pointing at the first one).
 *
 * Limits, stated: deduplication holds for SEQUENTIAL saves only -- two concurrent saves of the same href can both miss
 * the index and create two records (read-then-write, no transaction). And privacy is not provided here: the record and
 * the index are exactly as private as the branch the caller's RecordIO writes them to (see docs/en/URL-and-DOM.md §6).
 */
export async function saveUrl(io: RecordIO, input: string, options: { duplicate?: boolean } = {}): Promise<{ id: string; path: string; record: UrlRecord; reused: boolean }> {
  const p = place(input);
  const record = declareUrl(p);
  const key = `${INDEX_BRANCH}.${await indexKey(p.href)}`;
  if (!options.duplicate) {
    const existing = await io.read(key);
    if (typeof existing === 'string' && /^page_[0-9a-f]{32}$/.test(existing)) {
      const stored = await io.read(`${PAGES_BRANCH}.${existing}`);
      if (stored) {
        // the indexed record must be a valid record AND of this very URL: a wrong index entry pointing at another
        // perfectly valid record must not hand back someone else's URL
        if (readUrlRecord(stored).href !== p.href) throw new RecordError('index entry points at a record of another URL');
        return { id: existing, path: `${PAGES_BRANCH}.${existing}`, record: stored as UrlRecord, reused: true };
      }
    }
  }
  const id = newRecordId();
  const path = `${PAGES_BRANCH}.${id}`;
  await io.write(path, record);
  if (!options.duplicate || (await io.read(key)) == null) await io.write(key, id);
  return { id, path, record, reused: false };
}

/** The me:// address of a saved record, in the saver's namespace. */
export function recordAddress(namespace: string, id: string, op = 'read'): string {
  if (!/^page_[0-9a-f]{32}$/.test(id)) throw new RecordError(`not a record id: ${id}`);
  return `me://${namespace}:${op}/${PAGES_BRANCH}.${id}`;
}
