// Formula text -> AST. Hand-written tokenizer + Pratt parser.
import { parseCellName, MAX_ROWS, MAX_COLS } from './address';
import type { ErrorCode } from './values';

export type RefNode = { t: 'ref'; sheet?: string; row: number; col: number; absRow: boolean; absCol: boolean };
export type RangeNode = { t: 'range'; sheet?: string; a: RefNode; b: RefNode; whole?: 'cols' }; // whole: A:C, every row
export type Node =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'err'; v: ErrorCode }
  | RefNode
  | RangeNode
  | { t: 'badref' }
  | { t: 'empty' } // omitted argument, as in IF(A1,,2)
  | { t: 'paren'; e: Node } // kept so formulas re-print as typed
  | { t: 'unary'; op: '-' | '+'; e: Node }
  | { t: 'pct'; e: Node }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'call'; name: string; args: Node[] };

type Tok =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'ident'; v: string } // function names, TRUE/FALSE, cell names
  | { k: 'sheet'; v: string } // "Sheet2!" or "'My Sheet'!"
  | { k: 'err'; v: ErrorCode }
  | { k: 'op'; v: string }
  | { k: '('; v: '(' }
  | { k: ')'; v: ')' }
  | { k: ','; v: ',' }
  | { k: 'eof'; v: '' };

export class ParseError extends Error {}

const ERRORS: ErrorCode[] = ['#DIV/0!', '#REF!', '#NAME?', '#VALUE!', '#N/A', '#NUM!', '#ERROR!'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(src.slice(i));
      if (!m) throw new ParseError('Unexpected "' + c + '".');
      out.push({ k: 'num', v: parseFloat(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"') {
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new ParseError('Text is missing its closing quote.');
        if (src[i] === '"') {
          if (src[i + 1] === '"') { s += '"'; i += 2; continue; }
          i++;
          break;
        }
        s += src[i++];
      }
      out.push({ k: 'str', v: s });
      continue;
    }
    if (c === "'") {
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new ParseError('Sheet name is missing its closing quote.');
        if (src[i] === "'") {
          if (src[i + 1] === "'") { s += "'"; i += 2; continue; }
          i++;
          break;
        }
        s += src[i++];
      }
      if (src[i] !== '!') throw new ParseError('Expected "!" after a quoted sheet name.');
      i++;
      out.push({ k: 'sheet', v: s });
      continue;
    }
    if (c === '#') {
      const e = ERRORS.find((x) => src.slice(i, i + x.length).toUpperCase() === x);
      if (!e) throw new ParseError('Unknown error literal.');
      out.push({ k: 'err', v: e });
      i += e.length;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_.$]*/.exec(src.slice(i))!;
      i += m[0].length;
      if (src[i] === '!') { out.push({ k: 'sheet', v: m[0] }); i++; continue; }
      out.push({ k: 'ident', v: m[0] });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') { out.push({ k: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>:%'.includes(c)) { out.push({ k: 'op', v: c }); i++; continue; }
    if (c === '(') { out.push({ k: '(', v: '(' }); i++; continue; }
    if (c === ')') { out.push({ k: ')', v: ')' }); i++; continue; }
    if (c === ',' || c === ';') { out.push({ k: ',', v: ',' }); i++; continue; }
    throw new ParseError('Unexpected "' + c + '".');
  }
  out.push({ k: 'eof', v: '' });
  return out;
}

// Binding powers: comparison < & < +- < */ < ^ < unary < % < :
const BIN: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };
const UNARY_BP = 6;

export function parseFormula(text: string): Node {
  // text is the formula without the leading "="
  const toks = tokenize(text);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];

  function refFrom(name: string, sheet?: string): RefNode | null {
    const a = parseCellName(name);
    if (!a) return null;
    return { t: 'ref', sheet, row: a.row, col: a.col, absRow: a.absRow, absCol: a.absCol };
  }

  // whole-column range such as A:A or $B:D (every row of those columns)
  function colRange(name: string, sheet?: string): RangeNode | null {
    if (!/^\$?[A-Za-z]{1,3}$/.test(name) || !(peek().k === 'op' && peek().v === ':')) return null;
    const save = p;
    next();
    const n = peek();
    if (n.k !== 'ident' || !/^\$?[A-Za-z]{1,3}$/.test(n.v)) { p = save; return null; }
    next();
    const a = parseCellName(name + '1'), b = parseCellName(n.v + '1');
    if (!a || !b) throw new ParseError('"' + name + ':' + n.v + '" is outside the sheet.');
    return { t: 'range', sheet, whole: 'cols', a: { t: 'ref', sheet, row: 0, col: a.col, absRow: true, absCol: a.absCol }, b: { t: 'ref', sheet, row: MAX_ROWS - 1, col: b.col, absRow: true, absCol: b.absCol } };
  }

  // nesting guard: a pasted =SUM(SUM(SUM(... thousands deep would otherwise overflow the stack
  let depth = 0;
  function primary(): Node {
    if (++depth > 200) throw new ParseError('The formula is nested too deeply (at most 200 levels).');
    try { return primary0(); } finally { depth--; }
  }
  function primary0(): Node {
    const tk = next();
    switch (tk.k) {
      case 'num': return { t: 'num', v: tk.v };
      case 'str': return { t: 'str', v: tk.v };
      case 'err': return tk.v === '#REF!' ? { t: 'badref' } : { t: 'err', v: tk.v };
      case '(': {
        const e = expr(0);
        if (next().k !== ')') throw new ParseError('Missing closing parenthesis.');
        return { t: 'paren', e };
      }
      case 'op':
        if (tk.v === '-' || tk.v === '+') return { t: 'unary', op: tk.v, e: expr(UNARY_BP) };
        throw new ParseError('Unexpected "' + tk.v + '".');
      case 'sheet': {
        const n = next();
        if (n.k === 'err' && n.v === '#REF!') return { t: 'badref' };
        if (n.k !== 'ident') throw new ParseError('Expected a cell after "' + tk.v + '!".');
        const cr = colRange(n.v, tk.v);
        if (cr) return cr;
        const r = refFrom(n.v, tk.v);
        if (!r) throw new ParseError('"' + n.v + '" is not a cell.');
        return maybeRange(r);
      }
      case 'ident': {
        const up = tk.v.toUpperCase();
        if (peek().k === '(') {
          next();
          const args: Node[] = [];
          if (peek().k !== ')') {
            for (;;) {
              if (peek().k === ',' || peek().k === ')') args.push({ t: 'empty' });
              else args.push(expr(0));
              if (peek().k === ',') { next(); continue; }
              break;
            }
          }
          if (next().k !== ')') throw new ParseError('Missing closing parenthesis in ' + up + '().');
          return { t: 'call', name: up, args };
        }
        if (up === 'TRUE' || up === 'FALSE') return { t: 'bool', v: up === 'TRUE' };
        const cr = colRange(tk.v);
        if (cr) return cr;
        const r = refFrom(tk.v);
        if (r) return maybeRange(r);
        throw new ParseError('Unknown name "' + tk.v + '".');
      }
      case 'eof': throw new ParseError('The formula ends too early.');
      default: throw new ParseError('Unexpected "' + tk.v + '".');
    }
  }

  function maybeRange(a: RefNode): Node {
    if (peek().k === 'op' && peek().v === ':') {
      next();
      const n = next();
      if (n.k !== 'ident') throw new ParseError('Expected a cell after ":".');
      const b = refFrom(n.v, a.sheet);
      if (!b) throw new ParseError('"' + n.v + '" is not a cell.');
      return { t: 'range', sheet: a.sheet, a, b };
    }
    return a;
  }

  function expr(minBp: number): Node {
    let left = primary();
    for (;;) {
      const tk = peek();
      if (tk.k === 'op' && tk.v === '%') { next(); left = { t: 'pct', e: left }; continue; }
      if (tk.k !== 'op') break;
      const bp = BIN[tk.v];
      if (bp === undefined || bp <= minBp) {
        // ^ is left-associative in spreadsheets, same as others
        break;
      }
      next();
      const right = expr(bp);
      left = { t: 'bin', op: tk.v, l: left, r: right };
    }
    return left;
  }

  const node = expr(0);
  if (peek().k !== 'eof') throw new ParseError('Unexpected "' + peek().v + '" after the end of the formula.');
  return node;
}

/** Visits every reference in an AST. */
export function walkRefs(n: Node, fn: (r: RefNode | RangeNode) => void): void {
  switch (n.t) {
    case 'ref': case 'range': fn(n); return;
    case 'unary': case 'pct': case 'paren': walkRefs(n.e, fn); return;
    case 'bin': walkRefs(n.l, fn); walkRefs(n.r, fn); return;
    case 'call': n.args.forEach((a) => walkRefs(a, fn)); return;
  }
}

export const inBounds = (row: number, col: number) => row >= 0 && col >= 0 && row < MAX_ROWS && col < MAX_COLS;
