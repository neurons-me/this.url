// fix-dts.mjs -- tsc rewrites relative ".ts" imports to ".js" in the emitted JS, but not in the .d.ts files; a consumer
// would look for ./place.ts, which is not in dist. Rewrite them the same way.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = new URL('../dist/', import.meta.url).pathname;
let changed = 0;
for (const f of readdirSync(dir).filter((n) => n.endsWith('.d.ts'))) {
  const p = join(dir, f);
  const s = readFileSync(p, 'utf8');
  const out = s.replace(/(from\s+['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2').replace(/(import\(['"]\.{1,2}\/[^'"]+)\.ts(['"]\))/g, '$1.js$2');
  if (out !== s) { writeFileSync(p, out); changed += 1; }
}
console.log(`fix-dts: ${changed} declaration files`);
