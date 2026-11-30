// reader-client.ts -- the browser side of the local reader (reader.ts): a FetchPage that asks YOUR reader over HTTP.
// No Node imports: safe in a page.
//
//   const fetchPage = httpFetchPage('/url/read');            // your monad / dev server, same origin
//   const graph = await crawl(href, { fetchPage });
import type { FetchPage } from './crawl.ts';

/** The header the reader requires: a page from another origin cannot send it without a preflight the reader never approves. */
export const READER_HEADER = 'x-this-url-reader';

export function httpFetchPage(endpoint: string): FetchPage {
  return async (href, signal) => {
    const sep = endpoint.includes('?') ? '&' : '?';
    const res = await fetch(`${endpoint}${sep}url=${encodeURIComponent(href)}`, { signal, headers: { [READER_HEADER]: '1' }, credentials: 'omit' });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return data;
  };
}
