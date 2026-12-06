// Built-in functions. Each receives evaluated arguments: scalars or rectangular ranges.
import { CellError, ERR, Scalar, isError, toNumber, toText, toBool, compare, parseNumber } from './values';

export type RangeVal = { kind: 'range'; rows: number; cols: number; at: (r: number, c: number) => Scalar; key?: string };
export type Arg = Scalar | RangeVal;
export const isRange = (a: Arg): a is RangeVal => typeof a === 'object' && a !== null && (a as RangeVal).kind === 'range';

type Fn = (args: Arg[]) => Scalar;

/** Every value in the arguments, with a flag telling whether it came from a range (ranges skip text/booleans in math). */
function* each(args: Arg[]): Generator<[Scalar, boolean]> {
  for (const a of args) {
    if (isRange(a)) {
      for (let r = 0; r < a.rows; r++) for (let c = 0; c < a.cols; c++) yield [a.at(r, c), true];
    } else yield [a, false];
  }
}

/** Numbers the way SUM/AVERAGE/MIN/MAX see them; first error wins. */
function numbers(args: Arg[]): number[] | CellError {
  const out: number[] = [];
  for (const [v, fromRange] of each(args)) {
    if (isError(v)) return v;
    if (fromRange) {
      if (typeof v === 'number') out.push(v);
    } else {
      if (v === null) continue;
      const n = toNumber(v);
      if (isError(n)) return n;
      out.push(n);
    }
  }
  return out;
}

function scalarArg(a: Arg | undefined): Scalar {
  if (a === undefined) return null;
  if (isRange(a)) {
    if (a.rows === 1 && a.cols === 1) return a.at(0, 0);
    return ERR.value('Expected a single value but got a range.');
  }
  return a;
}
const num = (a: Arg | undefined) => toNumber(scalarArg(a));
const txt = (a: Arg | undefined) => toText(scalarArg(a));

function roundTo(x: number, digits: number, mode: 'half' | 'up' | 'down'): number {
  const d = Math.trunc(digits);
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  // shift via exponent strings to avoid binary drift (2.675 -> 2.68)
  const shifted = Number(ax + 'e' + d);
  const corrected = Number(shifted.toPrecision(15));
  let r: number;
  if (mode === 'half') r = Math.round(corrected);
  else if (mode === 'up') r = Math.ceil(corrected);
  else r = Math.floor(corrected);
  return sign * Number(r + 'e' + -d);
}

/** Criteria such as ">10", "<>x", "apple", "a*" used by SUMIF/COUNTIF/AVERAGEIF. */
export function makeCriteria(c: Scalar): (v: Scalar) => boolean {
  if (typeof c === 'number' || typeof c === 'boolean') return (v) => v !== null && compare(v, c) === 0 && typeof v === typeof c;
  const s = c === null || isError(c) ? '' : String(c);
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(s)!;
  const op = m[1] || '=';
  const rhsText = m[2];
  const rhsNum = parseNumber(rhsText);
  if (rhsNum !== null) {
    return (v) => {
      if (typeof v !== 'number') return op === '<>' ? true : false;
      switch (op) {
        case '=': return v === rhsNum;
        case '<>': return v !== rhsNum;
        case '<': return v < rhsNum;
        case '>': return v > rhsNum;
        case '<=': return v <= rhsNum;
        default: return v >= rhsNum;
      }
    };
  }
  if (op === '=' || op === '<>') {
    const hasWild = /[*?]/.test(rhsText);
    const re = hasWild ? new RegExp('^' + rhsText.replace(/[.+^$()|[\]{}\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]') + '$', 'i') : null;
    const target = rhsText.toLowerCase();
    const eq = (v: Scalar) => {
      if (rhsText === '') return v === null || v === '';
      if (typeof v !== 'string') return false;
      return re ? re.test(v) : v.toLowerCase() === target;
    };
    return op === '=' ? eq : (v) => !eq(v);
  }
  return (v) => {
    if (typeof v !== 'string') return false;
    const cmp = compare(v, rhsText);
    return op === '<' ? cmp < 0 : op === '>' ? cmp > 0 : op === '<=' ? cmp <= 0 : cmp >= 0;
  };
}

function rangeArg(a: Arg | undefined): RangeVal | CellError {
  if (a === undefined) return ERR.value('Missing range.');
  if (isRange(a)) return a;
  if (isError(a)) return a;
  const v = a;
  return { kind: 'range', rows: 1, cols: 1, at: () => v };
}

/**
 * SUMIF/COUNTIF/AVERAGEIF with a plain equality criterion use a per-recalculation index of the ranges:
 * the first such call scans the range once, later calls with the same ranges are a hash lookup.
 * Safe because every formula that reads a range depends on all of its cells, so the dependency order
 * finishes those cells before the first lookup. The workbook clears the index before each pass.
 */
type Agg = { sum: number; nums: number; matches: number; err: CellError | null };
const aggCache = new Map<string, Map<string, Agg>>();
export function clearAggCache() { aggCache.clear(); }
const valueKey = (v: Scalar): string | null => (typeof v === 'number' ? 'n:' + v : typeof v === 'string' ? 's:' + v.toLowerCase() : null);
function plainKey(c: Scalar): string | null {
  if (typeof c === 'number') return 'n:' + c;
  if (typeof c !== 'string' || c === '' || /^[<>=]/.test(c) || /[*?~]/.test(c)) return null;
  const n = parseNumber(c);
  return n !== null ? 'n:' + n : 's:' + c.toLowerCase();
}
function indexed(range: RangeVal, sumRange: RangeVal): Map<string, Agg> {
  const ck = range.key + '|' + sumRange.key;
  let idx = aggCache.get(ck);
  if (idx) return idx;
  idx = new Map();
  for (let r = 0; r < range.rows; r++)
    for (let c = 0; c < range.cols; c++) {
      const k = valueKey(range.at(r, c));
      if (k === null) continue;
      let a = idx.get(k);
      if (!a) idx.set(k, (a = { sum: 0, nums: 0, matches: 0, err: null }));
      a.matches++;
      if (a.err) continue;
      const v = r < sumRange.rows && c < sumRange.cols ? sumRange.at(r, c) : null;
      if (isError(v)) a.err = v;
      else if (typeof v === 'number') { a.sum += v; a.nums++; }
    }
  aggCache.set(ck, idx);
  return idx;
}

function conditional(args: Arg[], kind: 'sum' | 'count' | 'avg'): Scalar {
  const range = rangeArg(args[0]);
  if (isError(range)) return range;
  const crit = scalarArg(args[1]);
  if (isError(crit)) return crit;
  const sumRange = args[2] !== undefined ? rangeArg(args[2]) : range;
  if (isError(sumRange)) return sumRange;
  const pk = range.key && sumRange.key ? plainKey(crit) : null;
  if (pk !== null) {
    const a = indexed(range, sumRange).get(pk);
    if (kind === 'count') return a ? a.matches : 0;
    if (a?.err) return a.err;
    if (kind === 'sum') return a ? a.sum : 0;
    return !a || a.nums === 0 ? ERR.div0() : a.sum / a.nums;
  }
  const test = makeCriteria(crit);
  let total = 0, count = 0;
  for (let r = 0; r < range.rows; r++)
    for (let c = 0; c < range.cols; c++) {
      if (!test(range.at(r, c))) continue;
      if (kind === 'count') { count++; continue; }
      const v = r < sumRange.rows && c < sumRange.cols ? sumRange.at(r, c) : null;
      if (isError(v)) return v;
      if (typeof v === 'number') { total += v; count++; }
    }
  if (kind === 'count') return count;
  if (kind === 'sum') return total;
  return count === 0 ? ERR.div0() : total / count;
}

function lookupEq(a: Scalar, b: Scalar): boolean {
  if (typeof a === 'string' && typeof b === 'string') {
    if (/[*?]/.test(b)) return makeCriteria('=' + b)(a);
    return a.toLowerCase() === b.toLowerCase();
  }
  return a !== null && typeof a === typeof b && compare(a, b) === 0;
}

/** Largest position whose value <= key in a sorted list (approximate match). */
function approxIndex(len: number, at: (i: number) => Scalar, key: Scalar, desc = false): number {
  let lo = 0, hi = len - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = at(mid);
    const cmp = v === null ? 1 : compare(v, key);
    if (!desc ? cmp <= 0 : cmp >= 0) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

export const FUNCTIONS: Record<string, Fn> = {
  SUM: (a) => { const n = numbers(a); return isError(n) ? n : n.reduce((s, x) => s + x, 0); },
  PRODUCT: (a) => { const n = numbers(a); return isError(n) ? n : n.length ? n.reduce((s, x) => s * x, 1) : 0; },
  AVERAGE: (a) => { const n = numbers(a); if (isError(n)) return n; return n.length ? n.reduce((s, x) => s + x, 0) / n.length : ERR.div0(); },
  MIN: (a) => { const n = numbers(a); return isError(n) ? n : n.length ? Math.min(...n) : 0; },
  MAX: (a) => { const n = numbers(a); return isError(n) ? n : n.length ? Math.max(...n) : 0; },
  MEDIAN: (a) => {
    const n = numbers(a); if (isError(n)) return n; if (!n.length) return ERR.num('MEDIAN needs at least one number.');
    const s = [...n].sort((x, y) => x - y); const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  },
  COUNT: (a) => { let c = 0; for (const [v, fr] of each(a)) { if (typeof v === 'number') c++; else if (!fr && typeof v === 'string' && parseNumber(v) !== null) c++; else if (!fr && typeof v === 'boolean') c++; } return c; },
  COUNTA: (a) => { let c = 0; for (const [v] of each(a)) if (v !== null) c++; return c; },
  COUNTBLANK: (a) => { let c = 0; for (const [v] of each(a)) if (v === null || v === '') c++; return c; },
  SUMIF: (a) => conditional(a, 'sum'),
  COUNTIF: (a) => conditional(a, 'count'),
  AVERAGEIF: (a) => conditional(a, 'avg'),
  AND: (a) => logic(a, true),
  OR: (a) => logic(a, false),
  NOT: (a) => { const b = toBool(scalarArg(a[0])); return isError(b) ? b : !b; },
  ABS: (a) => { const n = num(a[0]); return isError(n) ? n : Math.abs(n); },
  SQRT: (a) => { const n = num(a[0]); if (isError(n)) return n; return n < 0 ? ERR.num('SQRT of a negative number.') : Math.sqrt(n); },
  POWER: (a) => pow(num(a[0]), num(a[1])),
  MOD: (a) => {
    const x = num(a[0]), y = num(a[1]);
    if (isError(x)) return x; if (isError(y)) return y;
    if (y === 0) return ERR.div0();
    const r = x - y * Math.floor(x / y);
    return Number(r.toPrecision(15));
  },
  INT: (a) => { const n = num(a[0]); return isError(n) ? n : Math.floor(n); },
  ROUND: (a) => round(a, 'half'),
  ROUNDUP: (a) => round(a, 'up'),
  ROUNDDOWN: (a) => round(a, 'down'),
  CONCATENATE: (a) => { let s = ''; for (const [v] of each(a)) { const t = toText(v); if (isError(t)) return t; s += t; } return s; },
  CONCAT: (a) => FUNCTIONS.CONCATENATE(a),
  LEN: (a) => { const t = txt(a[0]); return isError(t) ? t : t.length; },
  UPPER: (a) => { const t = txt(a[0]); return isError(t) ? t : t.toUpperCase(); },
  LOWER: (a) => { const t = txt(a[0]); return isError(t) ? t : t.toLowerCase(); },
  TRIM: (a) => { const t = txt(a[0]); return isError(t) ? t : t.replace(/ +/g, ' ').trim(); },
  LEFT: (a) => {
    const t = txt(a[0]); if (isError(t)) return t;
    const n = a.length > 1 ? num(a[1]) : 1; if (isError(n)) return n;
    if (n < 0) return ERR.value('LEFT needs a count of 0 or more.');
    return t.slice(0, Math.trunc(n));
  },
  RIGHT: (a) => {
    const t = txt(a[0]); if (isError(t)) return t;
    const n = a.length > 1 ? num(a[1]) : 1; if (isError(n)) return n;
    if (n < 0) return ERR.value('RIGHT needs a count of 0 or more.');
    const k = Math.trunc(n);
    return k === 0 ? '' : t.slice(-k);
  },
  MID: (a) => {
    const t = txt(a[0]); if (isError(t)) return t;
    const s = num(a[1]); if (isError(s)) return s;
    const n = num(a[2]); if (isError(n)) return n;
    if (s < 1 || n < 0) return ERR.value('MID needs a start of 1 or more and a length of 0 or more.');
    return t.substr(Math.trunc(s) - 1, Math.trunc(n));
  },
  VLOOKUP: (a) => {
    const key = scalarArg(a[0]); if (isError(key)) return key;
    const range = rangeArg(a[1]); if (isError(range)) return range;
    const idx = num(a[2]); if (isError(idx)) return idx;
    const sortedArg = a.length > 3 ? toBool(scalarArg(a[3])) : true; if (isError(sortedArg)) return sortedArg;
    const col = Math.trunc(idx);
    if (col < 1) return ERR.value('VLOOKUP column index must be 1 or more.');
    if (col > range.cols) return ERR.ref('VLOOKUP column index is outside the range.');
    let row = -1;
    if (sortedArg) row = approxIndex(range.rows, (i) => range.at(i, 0), key);
    else for (let r = 0; r < range.rows; r++) if (lookupEq(range.at(r, 0), key)) { row = r; break; }
    if (row < 0) return ERR.na('VLOOKUP found no match for ' + String(toText(key)) + '.');
    return range.at(row, col - 1);
  },
  MATCH: (a) => {
    const key = scalarArg(a[0]); if (isError(key)) return key;
    const range = rangeArg(a[1]); if (isError(range)) return range;
    const type = a.length > 2 ? num(a[2]) : 1; if (isError(type)) return type;
    if (range.rows > 1 && range.cols > 1) return ERR.na('MATCH needs a single row or column.');
    const len = Math.max(range.rows, range.cols);
    const at = (i: number) => (range.rows > 1 ? range.at(i, 0) : range.at(0, i));
    let pos = -1;
    if (type === 0) { for (let i = 0; i < len; i++) if (lookupEq(at(i), key)) { pos = i; break; } }
    else pos = approxIndex(len, at, key, type < 0);
    return pos < 0 ? ERR.na('MATCH found no match.') : pos + 1;
  },
  INDEX: (a) => {
    const range = rangeArg(a[0]); if (isError(range)) return range;
    let r = a.length > 1 && !(a[1] === null) ? num(a[1]) : 0; if (isError(r)) return r;
    let c = a.length > 2 ? num(a[2]) : 0; if (isError(c)) return c;
    r = Math.trunc(r); c = Math.trunc(c);
    if (range.rows === 1 && a.length === 2) { c = r; r = 1; }
    if (r === 0 && range.rows === 1) r = 1;
    if (c === 0 && range.cols === 1) c = 1;
    if (r < 1 || c < 1 || r > range.rows || c > range.cols) return ERR.ref('INDEX is outside the range.');
    return range.at(r - 1, c - 1);
  },
};

function logic(a: Arg[], isAnd: boolean): Scalar {
  let seen = false;
  let acc = isAnd;
  for (const [v, fr] of each(a)) {
    if (isError(v)) return v;
    if (v === null) continue;
    if (fr && typeof v === 'string') continue;
    const b = toBool(v);
    if (isError(b)) return b;
    seen = true;
    acc = isAnd ? acc && b : acc || b;
  }
  return seen ? acc : ERR.value((isAnd ? 'AND' : 'OR') + ' has no TRUE/FALSE values.');
}

function round(a: Arg[], mode: 'half' | 'up' | 'down'): Scalar {
  const x = num(a[0]); if (isError(x)) return x;
  const d = a.length > 1 ? num(a[1]) : 0; if (isError(d)) return d;
  return roundTo(x, d, mode);
}

export function pow(x: number | CellError, y: number | CellError): Scalar {
  if (isError(x)) return x;
  if (isError(y)) return y;
  if (x === 0 && y < 0) return ERR.div0();
  const r = Math.pow(x, y);
  return isFinite(r) && !isNaN(r) ? r : ERR.num('Result is not a real number.');
}

export const FUNCTION_NAMES = Object.keys(FUNCTIONS).concat(['IF', 'IFERROR']).sort();
