// this.url/place -- a URL declared, and stored in .me as a this.url record (docs/URL-DOM.md).
export { place, formatPlace, decodePart, queryEntries, PlaceError } from './place.ts';
export type { Place, QueryPart } from './place.ts';
export {
  declareUrl, readUrlRecord, newRecordId, indexKey, saveUrl, recordAddress, RecordError,
  RECORD_TYPE, RECORD_VERSION, PAGES_BRANCH, INDEX_BRANCH,
} from './record.ts';
export type { UrlRecord, RecordIO } from './record.ts';
