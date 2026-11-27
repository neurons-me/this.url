# this.url

> **A URL, declared.** The exact address as data.

```js
import { place, formatPlace, decodePart, queryEntries } from 'this.url/place';

const p = place('https://es.wikipedia.org/wiki/Pastor_alemán?oldid=123&lang=es#Historia');
// { input, href, scheme, host, path: ["wiki","Pastor_alem%C3%A1n"], query: [{name,value}…], fragment }
formatPlace(p) === p.href;   // always
p.path.map(decodePart);      // ["wiki", "Pastor_alemán"]
queryEntries(p);             // [["oldid","123"], ["lang","es"]]
```

- `href` is the exact, normalized address; the parts are kept raw (escapes untouched), the query as an ordered list
  (repeats, order, `a` vs `a=`), and "no `?`/`#`" is kept apart from an empty one.
- Not a place: non-URLs, `javascript:`, `data:`, `mailto:`, URLs with credentials.

Optional, only if you keep places in a `.me` tree: `declareUrl` / `saveUrl` (a `this.url` record at
`web.pages.page_<random id>`) and `this.url/sealed` (a private place, sealed for an audience; needs `this.me` with its
audience exports).

Entry `this.url` (the default) is still the old crawler; it will be rebuilt on `place()`.

Docs: https://neurons-me.github.io/this.url/ · MIT · [neurons.me](https://neurons.me)

```sh
npm test            # contract + record (node --test)
npm run test:compat # parity with cleaker/GUI (needs the all.this checkout)
npm run test:e2e    # me:// resolution on a disposable monad (needs the all.this checkout)
npm run build       # dist/ for this.url/place and this.url/sealed
```
