// selector.ts -- the `[...]` selector of .me, so walk() speaks the same grammar and nothing new.
//
// VERBATIM copies of this.me's src/utils.ts (parseFilterExpression, parseLogicalFilterExpression, compareValues,
// parseLiteralOrPath's literal part, parseSelectorSegment, parseSelectorKeys); tests/selector.parity.test.ts checks them
// against this.me's own functions, so the two cannot drift. this.me does not export them yet; when it does, this file
// becomes an import.
//
// What the grammar has (and therefore what walk() has):
//   [i]                 every item
//   [1..5]              a range, inclusive (keys "1".."5")
//   [["1","4"]]         a list of keys
//   [host == "x.org"]   a filter: >  <  >=  <=  ==  !=   joined by && and ||, left to right, no parentheses
// There is NO text operator (contains / starts with / pattern) in .me today; one would be agreed in this.me first.

export type FilterOp = '>' | '<' | '>=' | '<=' | '==' | '!=';
export type FilterClause = { left: string; op: FilterOp; right: string };

export function parseFilterExpression(expr: string): FilterClause | null {
  const s = String(expr ?? '').trim();
  const m = s.match(/^(.+?)\s*(>=|<=|==|!=|>|<)\s*(.+)$/);
  if (!m) return null;
  const left = m[1].trim();
  const op = m[2] as FilterOp;
  const right = m[3].trim();
  if (!left || !right) return null;
  return { left, op, right };
}

export function parseLogicalFilterExpression(expr: string): { clauses: FilterClause[]; ops: Array<'&&' | '||'> } | null {
  const raw = String(expr ?? '').trim();
  if (!raw) return null;
  const parts = raw.split(/\s*(&&|\|\|)\s*/).filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const clauses: FilterClause[] = [];
  const ops: Array<'&&' | '||'> = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      const clause = parseFilterExpression(parts[i]);
      if (!clause) return null;
      clauses.push(clause);
    } else {
      const op = parts[i] as '&&' | '||';
      if (op !== '&&' && op !== '||') return null;
      ops.push(op);
    }
  }
  if (clauses.length === 0) return null;
  if (ops.length !== Math.max(0, clauses.length - 1)) return null;
  return { clauses, ops };
}

export function compareValues(left: any, op: FilterOp, right: any): boolean {
  switch (op) {
    case '>': return left > right;
    case '<': return left < right;
    case '>=': return left >= right;
    case '<=': return left <= right;
    case '==': return left == right;
    case '!=': return left != right;
    default: return false;
  }
}

/** this.me's parseLiteralOrPath, with a path returned as its dotted text (walk() reads fields of a link, not a tree). */
export function parseLiteralOrField(raw: string): { kind: 'literal'; value: any } | { kind: 'field'; name: string } {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return { kind: 'literal', value: s.slice(1, -1) };
  if (s === 'true') return { kind: 'literal', value: true };
  if (s === 'false') return { kind: 'literal', value: false };
  if (s === 'null') return { kind: 'literal', value: null };
  const n = Number(s);
  if (Number.isFinite(n)) return { kind: 'literal', value: n };
  return { kind: 'field', name: s };
}

export function parseSelectorSegment(segment: string): { base: string; selector: string } | null {
  const s = String(segment ?? '').trim();
  const first = s.indexOf('[');
  const last = s.lastIndexOf(']');
  if (first <= 0 || last <= first) return null;
  if (last !== s.length - 1) return null;
  const base = s.slice(0, first).trim();
  const selector = s.slice(first + 1, last).trim();
  if (!base || !selector) return null;
  return { base, selector };
}

export function parseSelectorKeys(selector: string): string[] | null {
  const s = selector.trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
    return parts.map((p) => ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'")) ? p.slice(1, -1) : p));
  }
  const range = s.match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
  if (range) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    const step = start <= end ? 1 : -1;
    const out: string[] = [];
    const maxSpan = 10000;
    if (Math.abs(end - start) > maxSpan) return null;
    for (let n = start; step > 0 ? n <= end : n >= end; n += step) out.push(String(n));
    return out;
  }
  return null;
}
