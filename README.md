# this.url

> **A URL, declared.** The exact address as data that `.me`, cleaker, netget and `.GUI` read the same way.

```js
import { place, formatPlace } from 'this.url/place';

const p = place('https://es.wikipedia.org/wiki/Pastor_alemán?oldid=123#Historia');
p.href          // "https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=123#Historia"
p.path          // ["wiki", "Pastor_alem%C3%A1n"]
p.query         // [{ name: "oldid", value: "123" }]
p.fragment      // "Historia"
formatPlace(p)  // the exact href again, always
```

```
URL  →  this.url (the page)  →  this.DOM (what is inside it)  →  .GUI / Cleaker
```

**Docs:** https://neurons-me.github.io/this.url/ — [Place](https://neurons-me.github.io/this.url/docs/en/Place.html) ·
[URL and DOM](https://neurons-me.github.io/this.url/docs/en/URL-and-DOM.html)

| | |
|---|---|
| `npm/` | the JavaScript/TypeScript package `this.url` (place, crawl, walk; `this.url/reader` for Node, `this.url/reader-client` for the browser; optional `this.url/sealed`) |
| `py/`, `crate/` | Python and Rust, not implemented yet |
| `docs/` | the GitHub Pages site (same format as the other neurons.me sites) |

**Status:** declaring a URL, reading a page and its links as a graph (`crawl`), following chosen links with `.me`
selectors (`walk`) and the local reader are done and tested. npm: `this.url` 2.0.0 (it replaces the 1.x crawler).

MIT · [neurons.me](https://neurons.me)
