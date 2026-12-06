// AST -> formula text, with optional reference rewriting (copy/fill shift, sheet rename/delete).
import type { Node, RefNode } from './parser';
import { colToName, quoteSheetName, MAX_ROWS, MAX_COLS } from './address';

export interface Rewrite {
  /** move relative references by this many rows/cols (copy, paste, fill) */
  dr?: number;
  dc?: number;
  /** sheet renamed: old name -> new name (case-insensitive match) */
  rename?: { from: string; to: string };
  /** references to this sheet become #REF! */
  deleted?: string;
}

function strLit(s: string) {
  return '"' + s.replace(/"/g, '""') + '"';
}

function numLit(v: number) {
  const s = String(v);
  return s.includes('e') ? s.replace('e', 'E') : s;
}

function sameSheet(a: string | undefined, b: string) {
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}

function refText(r: RefNode, w: Rewrite): string | null {
  const row = r.absRow ? r.row : r.row + (w.dr || 0);
  const col = r.absCol ? r.col : r.col + (w.dc || 0);
  if (row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return null;
  return (r.absCol ? '$' : '') + colToName(col) + (r.absRow ? '$' : '') + (row + 1);
}

function sheetPrefix(name: string | undefined, w: Rewrite): string | null {
  if (name === undefined) return '';
  if (w.deleted && sameSheet(name, w.deleted)) return null;
  const n = w.rename && sameSheet(name, w.rename.from) ? w.rename.to : name;
  return quoteSheetName(n) + '!';
}

export function print(n: Node, w: Rewrite = {}): string {
  switch (n.t) {
    case 'num': return numLit(n.v);
    case 'str': return strLit(n.v);
    case 'bool': return n.v ? 'TRUE' : 'FALSE';
    case 'err': return n.v;
    case 'badref': return '#REF!';
    case 'empty': return '';
    case 'paren': return '(' + print(n.e, w) + ')';
    case 'ref': {
      const p = sheetPrefix(n.sheet, w);
      const t = refText(n, w);
      return p === null || t === null ? '#REF!' : p + t;
    }
    case 'range': {
      const p = sheetPrefix(n.sheet, w);
      const a = refText(n.a, w), b = refText(n.b, w);
      if (p === null || a === null || b === null) return '#REF!';
      return n.whole === 'cols' ? p + a.replace(/\$?\d+$/, '') + ':' + b.replace(/\$?\d+$/, '') : p + a + ':' + b;
    }
    case 'unary': return n.op + print(n.e, w);
    case 'pct': return print(n.e, w) + '%';
    case 'bin': return print(n.l, w) + n.op + print(n.r, w);
    case 'call': return n.name + '(' + n.args.map((a) => print(a, w)).join(',') + ')';
  }
}
