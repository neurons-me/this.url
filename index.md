---
layout: gui-doc
title: "this.url"
description: "A URL, declared. The exact address as data that .me, cleaker, netget and .GUI read the same way."
canonical: https://neurons-me.github.io/this.url/
crumb: this.url
---
# this.url

> **A URL, declared.**

A URL is an address. **this.url** turns it into data: its parts, and the exact address they rebuild. `.me` does not
know what a URL is, and does not need to: the dictionary comes with this.url when it is connected, the same way
`this.DOM` brings the page and `.GUI` brings the interface.

```
URL  →  this.url  →  this.DOM  →  .GUI / Cleaker
         the page      what is      shown and
         (address)     inside it    navigated
```

```js
import { place } from 'this.url/place';

place('https://es.wikipedia.org/wiki/Pastor_alemán#Historia').href
// "https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n#Historia"
```

<div class="doc-cards">
  <a class="card" href="https://neurons-me.github.io/this.url/docs/en/Place.html"><span class="card-kind">Guide</span><span class="card-title">Place</span><span class="card-desc">A URL, declared: the exact address as data.</span></a>
  <a class="card" href="https://neurons-me.github.io/this.url/docs/en/URL-and-DOM.html"><span class="card-kind">Design</span><span class="card-title">URL and DOM</span><span class="card-desc">A page, and a place inside it.</span></a>
</div>

**Status:** the declaration is done and tested. Following links (a page's links as a graph, for Cleaker to navigate)
is next. Not yet on npm.
