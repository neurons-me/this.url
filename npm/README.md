# this.url

> **A URL, declared.** The exact address as data — and the web around it, read and walked from your own machine.

```sh
npm i this.url
```

## A place

```js
import { place, formatPlace, decodePart, queryEntries } from 'this.url';

const p = place('https://es.wikipedia.org/wiki/Pastor_alemán?oldid=123&lang=es#Historia');
// { input, href, scheme, host, path: ["wiki","Pastor_alem%C3%A1n"], query: [{name,value}…], fragment }
formatPlace(p) === p.href;   // always
p.path.map(decodePart);      // ["wiki", "Pastor_alemán"]
queryEntries(p);             // [["oldid","123"], ["lang","es"]]
```

- `href` is the exact, normalized address; the parts are kept raw (escapes untouched), the query as an ordered list
  (repeats, order, `a` vs `a=`), and "no `?`/`#`" is kept apart from an empty one.
- Not a place: non-URLs, `javascript:`, `data:`, `mailto:`, URLs with credentials.

## A page and its links

```js
import { crawl, walk } from 'this.url';
import { createLocalReader } from 'this.url/reader';   // Node: your machine reads

const fetchPage = createLocalReader();

const page = await crawl('https://es.wikipedia.org/wiki/Pastor_alemán', { fetchPage });
// { root, nodes: [{ key, place, status, title }], edges: [{ from, to, href, text }] }

// follow only the links you choose, with .me's own selectors: one .links[...] per level
const path = await walk('https://es.wikipedia.org/wiki/Pastor_alemán',
  'links[path == "/wiki/Alemania"].links[1..3]', { fetchPage });
// { levels, followed, reached, steps, truncated, nodes, edges }
```

A link has `href`, `text`, `host` and `path`; selectors are `.me`'s: `[i]`, ranges `[1..5]`, key lists
`[["1","4"]]`, filters `> < >= <= == !=` joined by `&&` / `||`. Anything else is refused, never guessed.

## The local reader

`.me` runs on your machine, so pages are read here — never by a namespace's server on your behalf.
`createLocalReader()` (Node) never reads loopback, link-local or cloud-metadata addresses, and reads private networks
only with `{ allowPrivate: true }` (a link you were sent must not read your router). The address is checked inside the
connection itself, so DNS rebinding cannot slip past it; every redirect is checked again.

For a page in the browser, expose it from your own process — only your own interface may use it:

```js
import { readerHandler } from 'this.url/reader';         // server (Node): GET /url/read?url=…
app.use(readerHandler());

import { httpFetchPage } from 'this.url/reader-client';  // browser
const fetchPage = httpFetchPage('/url/read');
```

## Optional: places in a `.me` tree

`declareUrl` / `saveUrl` keep a place as a `this.url` record at `web.pages.page_<random id>`; `this.url/sealed` keeps a
private place, sealed for an audience (needs `this.me` with its audience exports, an optional peer).

Docs: https://neurons-me.github.io/this.url/ · MIT · [neurons.me](https://neurons.me)

> 2.0.0 replaces the 1.x crawler (a `URL` class on axios/cheerio): no runtime dependencies now.

```sh
npm test            # place, record, crawl, walk, reader (node --test, Node ≥ 22.6)
npm run build       # dist/
```
