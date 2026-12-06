// Runtime values and spreadsheet errors.
export type ErrorCode = '#DIV/0!' | '#REF!' | '#NAME?' | '#VALUE!' | '#N/A' | '#NUM!' | '#ERROR!';

export class CellError {
  constructor(public code: ErrorCode, public message: string) {}
  toString() {
    return this.code;
  }
}

export type Scalar = number | string | boolean | null | CellError; // null = empty cell

export const isError = (v: unknown): v is CellError => v instanceof CellError;

export const ERR = {
  div0: () => new CellError('#DIV/0!', 'Division by zero.'),
  ref: (msg = 'Reference does not exist.') => new CellError('#REF!', msg),
  circular: () => new CellError('#REF!', 'Circular dependency detected.'),
  name: (fn: string) => new CellError('#NAME?', 'Unknown function: ' + fn + '.'),
  value: (msg = 'Wrong type of value.') => new CellError('#VALUE!', msg),
  na: (msg = 'No match found.') => new CellError('#N/A', msg),
  num: (msg = 'Number out of range.') => new CellError('#NUM!', msg),
  parse: (msg: string) => new CellError('#ERROR!', msg),
};

/** Formats a number the way a spreadsheet shows it in General format (15 significant digits). */
export function numberToText(n: number): string {
  if (!isFinite(n)) return n > 0 ? '#NUM!' : '#NUM!';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  let s = n.toPrecision(15);
  if (s.includes('e')) {
    const [m, e] = s.split('e');
    const mm = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m;
    return mm + 'E' + (e.startsWith('-') ? e : '+' + e.replace('+', ''));
  }
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

export function toText(v: Scalar): string | CellError {
  if (isError(v)) return v;
  if (v === null) return '';
  if (typeof v === 'number') return numberToText(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return v;
}

const NUMERIC = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*%?\s*$/;

/** Parses user text as a number ("12", "-3.5", "1e3", "15%"); null if not numeric. */
export function parseNumber(s: string): number | null {
  if (!NUMERIC.test(s)) return null;
  const t = s.trim();
  const n = t.endsWith('%') ? parseFloat(t.slice(0, -1)) / 100 : parseFloat(t);
  return Number.isFinite(n) ? n : null; // 1e999 is text, as in Sheets
}

/** What a person types that a spreadsheet reads as a formatted number: "$1,200.50", "1,200", "12.5%". */
export function parseTyped(s: string): { n: number; fmt: 'currency' | 'number' | 'percent'; dec: number } | null {
  const m = /^\s*([-+]?)(\$?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*(%?)\s*$/.exec(s);
  if (!m || (!m[3] && !m[4])) return null;
  const [, sign, cur, int = '0', frac = '', pct] = m;
  if (cur && pct) return null;
  const grouped = int.includes(',');
  if (!cur && !pct && !grouped) return null; // plain number: no format needed
  const n = Number(sign + int.replace(/,/g, '') + frac);
  if (!isFinite(n)) return null;
  const dec = frac ? frac.length - 1 : 0;
  if (cur) return { n, fmt: 'currency', dec: Math.max(2, dec) };
  if (pct) return { n: n / 100, fmt: 'percent', dec };
  return { n, fmt: 'number', dec };
}

export function toNumber(v: Scalar): number | CellError {
  if (isError(v)) return v;
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '') return 0;
  const n = parseNumber(v);
  return n === null ? ERR.value('"' + v + '" is text, not a number.') : n;
}

export function toBool(v: Scalar): boolean | CellError {
  if (isError(v)) return v;
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const u = v.toUpperCase();
  if (u === 'TRUE') return true;
  if (u === 'FALSE') return false;
  return ERR.value('"' + v + '" is not TRUE or FALSE.');
}

/** Spreadsheet ordering: numbers < text < booleans; text compares case-insensitively. Empty acts as 0 or "". */
export function compare(a: Scalar, b: Scalar): number {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const rank = (x: Scalar) => (typeof x === 'number' ? 0 : typeof x === 'string' ? 1 : 2);
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === 'string' && typeof b === 'string') {
    const x = a.toLowerCase(), y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const x = Number(a), y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
