// selector.parity.test.ts -- src/selector.ts must stay a copy of this.me's selector functions (src/utils.ts).
// Run: node --test tests/selector.parity.test.ts   (needs the this.me sources next to this repo, as in all.this)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mine from '../src/selector.ts';
import * as me from '../../../../me/Typescript/src/utils.ts';

const FILTERS = ['age > 18', 'host == "w.test"', 'a>=1', 'x != y', 'text == "a>b"', 'a == 1 && b == 2 || c < 3', 'a', '== 1', 'a ==', ''];
const SELECTORS = ['1..5', '5..1', '-2..2', '0..20000', '["1","3"]', "['a', b]", '[]', 'i', 'age > 1', 'x => x.a'];
const SEGMENTS = ['links[1..2]', 'links', '[1]', 'links[]', 'links[a]b', 'links[x[1]]', ' links [ i ] '];
const VALUES = ['"s"', "'s'", 'true', 'false', 'null', '12', '-1.5', 'field'];

test('filters parse the same', () => {
  for (const f of FILTERS) {
    assert.deepEqual(mine.parseFilterExpression(f), me.parseFilterExpression(f), f);
    assert.deepEqual(mine.parseLogicalFilterExpression(f), me.parseLogicalFilterExpression(f), f);
  }
});

test('selectors and segments parse the same', () => {
  for (const s of SELECTORS) assert.deepEqual(mine.parseSelectorKeys(s), me.parseSelectorKeys(s), s);
  for (const s of SEGMENTS) assert.deepEqual(mine.parseSelectorSegment(s), me.parseSelectorSegment(s), s);
});

test('comparisons and literals agree', () => {
  const ops = ['>', '<', '>=', '<=', '==', '!='] as const;
  for (const op of ops) for (const [a, b] of [[1, 2], ['a', 'b'], [2, '2'], ['x', 'x']] as const) {
    assert.equal(mine.compareValues(a, op, b), me.compareValues(a, op, b), `${a} ${op} ${b}`);
  }
  for (const v of VALUES) {
    const m = me.parseLiteralOrPath(v), o = mine.parseLiteralOrField(v);
    if (m.kind === 'literal') assert.deepEqual(o, m, v);
    else assert.deepEqual([o.kind, (o as any).name], ['field', m.parts.join('.')], v);
  }
});
