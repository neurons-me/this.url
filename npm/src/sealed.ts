// sealed.ts -- a saved place that only its audience can read (docs/en/URL-and-DOM.md §6).
//
// The monad answers a read either public (everyone) or closed (everyone, the owner too): it has no "this audience"
// read. A .me audience is not a list checked at the door, it is the set of keys that can decrypt (this.me
// sealAudience/openAudience). So a private place is SEALED on the client and stored as an opaque envelope:
//
//   me://<ns>:read/web.pages.<id>  --resolve-->  { type: "this.url/sealed", version: 1, envelope }   (anyone can fetch it)
//                                                 --openAudience(member keys)-->  the this.url record  --href-->  https://…
//
// The envelope reveals neither the URL nor its host. Only a member's private key opens it; anyone else gets an error.
//
// The dedup index cannot be a plain hash of the href (anyone could hash a guessed URL and look it up): its key is an
// HMAC of the href under an index secret only the saver holds, `web.index.k_<hmac>`. Its value is the random record id,
// which says nothing by itself.
import { openAudience, sealAudience } from 'this.me';
import type { AudienceFormula, AudienceKey } from 'this.me';
import { place } from './place.ts';
import { declareUrl, INDEX_BRANCH, newRecordId, PAGES_BRANCH, readUrlRecord, RecordError, type RecordIO, type UrlRecord } from './record.ts';
import type { Place } from './place.ts';

export const SEALED_TYPE = 'this.url/sealed';

export type SealedRecord = {
  type: typeof SEALED_TYPE;
  version: 1;
  /** this.me AudienceEnvelopeV1: { version, audience, epoch, ciphertext, tree }. */
  envelope: unknown;
};

/** Seals a place's record for an audience (array = any member, { and } = all together). */
export async function sealPlace(p: Place, audience: AudienceFormula): Promise<SealedRecord> {
  return { type: SEALED_TYPE, version: 1, envelope: await sealAudience(declareUrl(p), audience) };
}

/** Opens a sealed record with the keys held; throws if they do not satisfy its audience. Checks the record inside. */
export async function openPlace(value: unknown, keys: ReadonlyArray<AudienceKey>): Promise<Place> {
  if (!value || typeof value !== 'object' || (value as SealedRecord).type !== SEALED_TYPE) throw new RecordError('not a sealed this.url record');
  if ((value as SealedRecord).version !== 1) throw new RecordError('unsupported sealed record version');
  const record = await openAudience((value as SealedRecord).envelope as never, keys);
  return readUrlRecord(record);
}

/** The private dedup index key: HMAC-SHA256(indexSecret, href). Without the secret it cannot be computed. */
export async function privateIndexKey(href: string, indexSecret: Uint8Array): Promise<string> {
  if (!(indexSecret instanceof Uint8Array) || indexSecret.length < 32) throw new RecordError('index secret must be at least 32 bytes');
  const subtle = globalThis.crypto.subtle;
  // a copy backed by a plain ArrayBuffer (what WebCrypto's BufferSource type requires)
  const key = await subtle.importKey('raw', new Uint8Array(indexSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await subtle.sign('HMAC', key, new TextEncoder().encode(href));
  return `k_${Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Saves a place sealed for `audience`. Reuses the record already indexed for that exact href (opened with `keys` and
 * checked to be of that href); `{ duplicate: true }` always creates a new one. Same limits as saveUrl: sequential
 * dedup only.
 */
export async function saveSealedUrl(
  io: RecordIO,
  input: string,
  options: { audience: AudienceFormula; keys: ReadonlyArray<AudienceKey>; indexSecret: Uint8Array; duplicate?: boolean },
): Promise<{ id: string; path: string; reused: boolean; record: UrlRecord }> {
  const p = place(input);
  const key = `${INDEX_BRANCH}.${await privateIndexKey(p.href, options.indexSecret)}`;
  if (!options.duplicate) {
    const existing = await io.read(key);
    if (typeof existing === 'string' && /^page_[0-9a-f]{32}$/.test(existing)) {
      const stored = await io.read(`${PAGES_BRANCH}.${existing}`);
      if (stored) {
        const opened = await openPlace(stored, options.keys);
        if (opened.href !== p.href) throw new RecordError('index entry points at a record of another URL');
        return { id: existing, path: `${PAGES_BRANCH}.${existing}`, reused: true, record: declareUrl(opened) };
      }
    }
  }
  const id = newRecordId();
  const path = `${PAGES_BRANCH}.${id}`;
  await io.write(path, await sealPlace(p, options.audience));
  if (!options.duplicate || (await io.read(key)) == null) await io.write(key, id);
  return { id, path, reused: false, record: declareUrl(p) };
}
