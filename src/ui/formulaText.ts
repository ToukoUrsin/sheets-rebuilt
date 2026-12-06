// Reading formula text while it is being typed (it may be incomplete, so no full parse).
import { FUNCTION_NAMES } from '../engine/functions';
import { parseCellName } from '../engine/address';

export const REF_COLORS = ['#1f6feb', '#d1242f', '#8250df', '#1a7f37', '#bc4c00', '#bf3989', '#0a7e8c', '#6e7781'];

export interface RefSpan { start: number; end: number; text: string; sheet?: string; r1: number; c1: number; r2: number; c2: number; color: string }

const REF = /(\$?[A-Za-z]{1,3}\$?[0-9]{1,7})(?::(\$?[A-Za-z]{1,3}\$?[0-9]{1,7}))?(?![A-Za-z0-9_(!.])/y;
const isWord = (ch: string | undefined) => !!ch && /[A-Za-z0-9_.]/.test(ch);

/** Cell and range references in formula text, each with a colour (same text, same colour). */
export function findRefs(text: string): RefSpan[] {
  const out: RefSpan[] = [];
  if (!text.startsWith('=')) return out;
  const colors = new Map<string, string>();
  let i = 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') { const j = text.indexOf('"', i + 1); i = j < 0 ? text.length : j + 1; continue; }
    let start = i, sheet: string | undefined;
    if (ch === "'") {
      let j = i + 1, name = '';
      while (j < text.length) { if (text[j] === "'" && text[j + 1] === "'") { name += "'"; j += 2; continue; } if (text[j] === "'") break; name += text[j++]; }
      if (text[j] === "'" && text[j + 1] === '!') { sheet = name; i = j + 2; } else { i = j + 1; continue; }
    } else if (/[A-Za-z_]/.test(ch) && !isWord(text[i - 1])) {
      const m = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(text.slice(i));
      if (m) { sheet = m[1]; i += m[0].length; }
    }
    if (sheet !== undefined || ((/[A-Za-z$]/.test(ch)) && !isWord(text[i - 1]))) {
      REF.lastIndex = i;
      const m = REF.exec(text);
      if (m) {
        const a = parseCellName(m[1]), b = m[2] ? parseCellName(m[2]) : a;
        if (a && b) {
          const key = (sheet ? sheet.toLowerCase() + '!' : '') + m[0].replace(/\$/g, '').toUpperCase();
          if (!colors.has(key)) colors.set(key, REF_COLORS[colors.size % REF_COLORS.length]);
          out.push({ start, end: i + m[0].length, text: text.slice(start, i + m[0].length), sheet, r1: Math.min(a.row, b.row), r2: Math.max(a.row, b.row), c1: Math.min(a.col, b.col), c2: Math.max(a.col, b.col), color: colors.get(key)! });
          i += m[0].length;
          continue;
        }
      }
    }
    if (isWord(ch)) { while (i < text.length && isWord(text[i])) i++; continue; }
    i = start === i ? i + 1 : i;
  }
  return out;
}

function inString(text: string, caret: number) {
  let n = 0;
  for (let i = 0; i < caret; i++) if (text[i] === '"') n++;
  return n % 2 === 1;
}

/** The function name being typed at the caret, if any. */
export function wordAtCaret(text: string, caret: number): { start: number; word: string } | null {
  if (!text.startsWith('=') || inString(text, caret)) return null;
  const m = /[A-Za-z][A-Za-z0-9.]*$/.exec(text.slice(0, caret));
  if (!m) return null;
  const before = text[m.index - 1];
  if (m.index > 0 && before !== undefined && !/[=(+\-*/^&,;<> ]/.test(before)) return null;
  if (isWord(text[caret])) return null;
  return { start: m.index, word: m[0] };
}

export function suggest(text: string, caret: number): { start: number; items: string[] } | null {
  const w = wordAtCaret(text, caret);
  if (!w) return null;
  const u = w.word.toUpperCase();
  const items = FUNCTION_NAMES.filter((n) => n.startsWith(u) && n !== u).slice(0, 8);
  const exact = FUNCTION_NAMES.includes(u);
  if (!items.length && !exact) return null;
  return { start: w.start, items: exact ? [u, ...items] : items };
}

/** The innermost function call the caret is inside, and which argument it is on. */
export function callAtCaret(text: string, caret: number): { name: string; arg: number } | null {
  if (!text.startsWith('=')) return null;
  const stack: { name: string; arg: number }[] = [];
  let inStr = false;
  for (let i = 1; i < caret; i++) {
    const ch = text[i];
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '(') { const m = /([A-Za-z][A-Za-z0-9.]*)\s*$/.exec(text.slice(0, i)); stack.push({ name: m ? m[1].toUpperCase() : '', arg: 0 }); }
    else if (ch === ')') stack.pop();
    else if ((ch === ',' || ch === ';') && stack.length) stack[stack.length - 1].arg++;
  }
  for (let k = stack.length - 1; k >= 0; k--) if (stack[k].name) return stack[k];
  return null;
}

/** Whether a click on a cell should insert a reference at the caret (point mode). */
export function canPoint(text: string, caret: number): boolean {
  if (!text.startsWith('=') || inString(text, caret)) return false;
  const before = text.slice(0, caret).trimEnd();
  return /[=(,;+\-*/^&<>:]$/.test(before);
}
