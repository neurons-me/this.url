// parsers.compat.test.ts -- every alter ego this.url writes must survive the two me:// parsers already in the
// environment, and the segments must come back exact. Not "the parser accepts the string": the parser's own output is
// read back with readAlterEgo and compared with the original segments.
//
// Run (needs the monorepo checkouts next to this package; uses GUI's tsx for its path aliases):
//   ../../GUI/Typescript/node_modules/.bin/tsx --test tests/parsers.compat.test.ts
//
// What the parsers do TODAY (2026-11-27), pinned below so a change is noticed:
//   * GUI parseNRPExpression: tokenizes `host/path…` as one token; inside [...] it takes any character but counts
//     brackets without knowing quotes (so a raw ']' inside a key would end it -- the writer never emits one). It does
//     NOT split the path into segments, and it accepts an ambiguous key like ["x"y"].
//   * cleaker parseTarget: requires the operation (`namespace[context]:operation/path`), so it takes the TARGET form
//     (alterEgoTarget, `me://host:read/…`), not the bare address; keeps the path as one raw string, no segments.
// Needed parser change (explicit, NOT made in this step): to recover segments natively, both parsers would read the
// path with this.url's readAlterEgo (or the same grammar): `.`-separated plain identifiers and ["…"] keys with the
// escapes \\ \" \uXXXX, rejecting an unescaped quote inside a key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { alterEgo, alterEgoTarget, decodePart, place, readAlterEgo } from '../src/place.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const allThis = path.resolve(here, '../../../..');
const { parseNRPExpression } = await import(pathToFileURL(path.join(allThis, 'packages/GUI/Typescript/src/gui/All.This/NRP/Beatle/NRPExpression.ts')).href);
const { parseTarget } = await import(pathToFileURL(path.join(allThis, 'modules/cleaker/Typescript/src/index.ts')).href);

const URLS = [
  'https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=123#Historia',
  'https://x.org/a%2Fb/c',
  'https://x.org/a b/ñ',
  'https://x.org/x%22y/x%5Cy',            // a quote and a backslash in segments
  'https://x.org/a%5Db%5Bc',              // brackets in a segment
  'https://x.org/100%25/v1.2.3',
  'https://x.org/%E2%9C%93/%F0%9F%90%95',
  'https://cleaker.me/docs/en/The-Model',
  'https://x.org/',
];

test('GUI parseNRPExpression: valid, and its namespace value reads back to the same segments', () => {
  for (const u of URLS) {
    const p = place(u);
    const me = alterEgo(p);
    const parsed = parseNRPExpression(me);
    assert.equal(parsed.syntaxValid, true, `${me}: ${JSON.stringify(parsed.errors ?? parsed.error)}`);
    const value = String(parsed.ast?.value ?? '');
    assert.equal(value, me, `GUI kept the alter ego unchanged: ${me}`);
    const expected = p.path.map(decodePart).filter((s) => s !== '');
    assert.deepEqual(readAlterEgo(value).segments, expected, u);
  }
});

test('cleaker parseTarget: the target form is accepted, and its path reads back to the same segments', () => {
  for (const u of URLS) {
    const p = place(u);
    const me = alterEgoTarget(p);
    const target = parseTarget(me);
    assert.equal(target.operation ?? target.op ?? 'read', 'read', me);
    const host = target.namespace?.fqdn ?? '';
    assert.equal(host, readAlterEgo(me).host, me);
    const rebuilt = target.path ? `me://${host}/${target.path}` : `me://${host}`;
    const expected = p.path.map(decodePart).filter((s) => s !== '');
    assert.deepEqual(readAlterEgo(rebuilt).segments, expected, `${u} -> path "${target.path}"`);
  }
});

test('pinned: today neither parser splits segments, and GUI accepts an ambiguous key (the needed change, above)', () => {
  const parsed = parseNRPExpression('me://h.test/wiki["x"y"]');
  assert.equal(parsed.syntaxValid, true, 'GUI accepts an unescaped quote inside a key today');
  assert.throws(() => readAlterEgo('me://h.test/wiki["x"y"]'), 'this.url refuses it');
  assert.equal(typeof parseTarget('me://h.test:read/a["b.c"]').path, 'string', 'cleaker keeps the path as one string');
  assert.throws(() => parseTarget('me://h.test/a'), 'cleaker refuses the bare address (no operation)');
  assert.equal(parseNRPExpression(alterEgoTarget(place('https://x.org/a/b'))).syntaxValid, true, 'GUI accepts the target form too');
});
