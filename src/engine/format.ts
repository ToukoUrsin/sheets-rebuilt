// How a value is shown in a cell.
import { Scalar, isError, numberToText } from './values';

export type Fmt = 'auto' | 'number' | 'integer' | 'percent' | 'currency' | 'text';
export interface Style {
  b?: boolean;
  i?: boolean;
  s?: boolean; // strikethrough
  align?: 'left' | 'center' | 'right';
  fmt?: Fmt;
  dec?: number; // decimals for number/percent/currency
  color?: string;
  fill?: string;
}

const nfCache = new Map<string, Intl.NumberFormat>();
function nf(dec: number, grouping = true) {
  const k = dec + ':' + grouping;
  let f = nfCache.get(k);
  if (!f) nfCache.set(k, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: grouping })));
  return f;
}

/** General format: up to 10 significant digits, like a narrow spreadsheet column. */
function general(n: number): string {
  if (n === 0) return '0';
  const a = Math.abs(n);
  if (a >= 1e11 || a < 1e-9) return n.toExponential(2).replace('e+', 'E+').replace('e-', 'E-');
  const s = numberToText(Number(n.toPrecision(10)));
  return s;
}

export function display(v: Scalar, st?: Style): { text: string; align: 'left' | 'center' | 'right'; error: boolean } {
  const fmt = st?.fmt || 'auto';
  if (isError(v)) return { text: v.code, align: st?.align || 'center', error: true };
  if (v === null) return { text: '', align: 'left', error: false };
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', align: st?.align || 'center', error: false };
  if (typeof v === 'string') return { text: v, align: st?.align || 'left', error: false };
  let text: string;
  const dec = st?.dec;
  switch (fmt) {
    case 'number': text = nf(dec ?? 2).format(v); break;
    case 'integer': text = nf(0).format(v); break;
    case 'percent': text = nf(dec ?? 1).format(v * 100) + '%'; break;
    case 'currency': text = (v < 0 ? '-$' : '$') + nf(dec ?? 2).format(Math.abs(v)); break;
    case 'text': text = numberToText(v); break;
    default: text = dec !== undefined ? nf(dec, false).format(v) : general(v);
  }
  return { text, align: st?.align || 'right', error: false };
}
