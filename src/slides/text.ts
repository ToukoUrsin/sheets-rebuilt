// The text model of a box: paragraphs of runs. Editing works on a flat form
// (one string, paragraphs joined by "\n", one mark bitmask per UTF-16 unit),
// so every edit is a splice and the caret is a single number.
export const B = 1, I = 2, U = 4;
export interface Run { t: string; b?: boolean; i?: boolean; u?: boolean }
export type Paras = Run[][];
export interface Flat { s: string; m: number[] }

const runMark = (r: Run) => (r.b ? B : 0) | (r.i ? I : 0) | (r.u ? U : 0);
const markRun = (t: string, m: number): Run => {
  const r: Run = { t };
  if (m & B) r.b = true;
  if (m & I) r.i = true;
  if (m & U) r.u = true;
  return r;
};

export function toFlat(p: Paras): Flat {
  let s = '';
  const m: number[] = [];
  p.forEach((para, i) => {
    if (i) { s += '\n'; m.push(0); }
    for (const r of para) { s += r.t; const k = runMark(r); for (let j = 0; j < r.t.length; j++) m.push(k); }
  });
  return { s, m };
}

export function fromFlat(f: Flat): Paras {
  const out: Paras = [[]];
  let cur = '', mk = -1;
  const flush = () => { if (cur) out[out.length - 1].push(markRun(cur, mk)); cur = ''; };
  for (let i = 0; i < f.s.length; i++) {
    const ch = f.s[i];
    if (ch === '\n') { flush(); out.push([]); mk = -1; continue; }
    const k = f.m[i] || 0;
    if (k !== mk) { flush(); mk = k; }
    cur += ch;
  }
  flush();
  return out.map((p) => (p.length ? p : [{ t: '' }]));
}

export const plainText = (p: Paras) => p.map((para) => para.map((r) => r.t).join('')).join('\n');

/** Clipboard and typed text: one newline kind, no control characters, tabs kept. */
export function cleanText(t: string): string {
  return t.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F\u2028\u2029]/g, (c) => (c === '\u2028' || c === '\u2029' ? '\n' : ''));
}

export function splice(f: Flat, a: number, b: number, ins: Flat): Flat {
  return { s: f.s.slice(0, a) + ins.s + f.s.slice(b), m: [...f.m.slice(0, a), ...ins.m, ...f.m.slice(b)] };
}

export function plainFlat(t: string, mark: number): Flat {
  const s = cleanText(t);
  const m = new Array<number>(s.length);
  for (let i = 0; i < s.length; i++) m[i] = s[i] === '\n' ? 0 : mark;
  return { s, m };
}

export function slice(f: Flat, a: number, b: number): Flat {
  return { s: f.s.slice(a, b), m: f.m.slice(a, b) };
}

/** The mark new text gets at pos: that of the character before it, unless pos starts a paragraph. */
export function markAt(f: Flat, pos: number): number {
  if (pos > 0 && f.s[pos - 1] !== '\n') return f.m[pos - 1] || 0;
  if (pos < f.s.length && f.s[pos] !== '\n') return f.m[pos] || 0;
  return 0;
}

/** Turns a mark bit on for [a,b) unless every character already has it; then turns it off. */
export function toggleMark(f: Flat, a: number, b: number, bit: number): Flat {
  let all = true, any = false;
  for (let i = a; i < b; i++) if (f.s[i] !== '\n') { any = true; if (!(f.m[i] & bit)) { all = false; break; } }
  if (!any) return f;
  const m = f.m.slice();
  for (let i = a; i < b; i++) if (f.s[i] !== '\n') m[i] = all ? m[i] & ~bit : m[i] | bit;
  return { s: f.s, m };
}

/** Whether every character in [a,b) has the bit (for toolbar state). */
export function hasMark(f: Flat, a: number, b: number, bit: number): boolean {
  if (a === b) return !!(markAt(f, a) & bit);
  let any = false;
  for (let i = a; i < b; i++) if (f.s[i] !== '\n') { any = true; if (!(f.m[i] & bit)) return false; }
  return any;
}

// ---- grapheme and word boundaries (emoji ZWJ sequences, flags and combining marks move as one) ----
type Seg = { segment: string; index: number; isWordLike?: boolean };
type Segmenter = { segment(s: string): Iterable<Seg> };
const SegCtor = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter }).Segmenter;
const gSeg = SegCtor ? new SegCtor(undefined, { granularity: 'grapheme' }) : null;
const wSeg = SegCtor ? new SegCtor(undefined, { granularity: 'word' }) : null;

function graphemeStarts(s: string, from: number, to: number): number[] {
  // segment only the paragraph around the range, so long texts stay cheap
  const a = s.lastIndexOf('\n', from - 1) + 1;
  let b = s.indexOf('\n', to);
  if (b < 0) b = s.length;
  const part = s.slice(a, b);
  const out: number[] = [];
  if (gSeg) for (const g of gSeg.segment(part)) out.push(a + g.index);
  else for (let i = 0; i < part.length; i++) { const c = part.charCodeAt(i); if (!(c >= 0xdc00 && c <= 0xdfff)) out.push(a + i); }
  out.push(b);
  return out;
}

export function prevChar(s: string, pos: number): number {
  if (pos <= 0) return 0;
  if (s[pos - 1] === '\n') return pos - 1;
  const st = graphemeStarts(s, pos - 1, pos - 1);
  let r = st[0];
  for (const x of st) { if (x < pos) r = x; else break; }
  return r;
}

export function nextChar(s: string, pos: number): number {
  if (pos >= s.length) return s.length;
  if (s[pos] === '\n') return pos + 1;
  const st = graphemeStarts(s, pos, pos);
  for (const x of st) if (x > pos) return x;
  return s.length;
}

/** Snaps a position that falls inside a grapheme (e.g. from a hit test) to its start. */
export function snapChar(s: string, pos: number): number {
  if (pos <= 0 || pos >= s.length || s[pos - 1] === '\n' || s[pos] === '\n') return Math.max(0, Math.min(s.length, pos));
  const st = graphemeStarts(s, pos, pos);
  let r = st[0];
  for (const x of st) { if (x <= pos) r = x; else break; }
  return r;
}

function words(s: string, pos: number): { start: number; end: number; word: boolean }[] {
  const a = s.lastIndexOf('\n', pos - 1) + 1;
  let b = s.indexOf('\n', pos);
  if (b < 0) b = s.length;
  const part = s.slice(a, b);
  const out: { start: number; end: number; word: boolean }[] = [];
  if (wSeg) for (const w of wSeg.segment(part)) out.push({ start: a + w.index, end: a + w.index + w.segment.length, word: !!w.isWordLike });
  else { const re = /\w+|\W+/g; let m; while ((m = re.exec(part))) out.push({ start: a + m.index, end: a + m.index + m[0].length, word: /\w/.test(m[0]) }); }
  return out;
}

export function prevWord(s: string, pos: number): number {
  if (pos <= 0) return 0;
  if (s[pos - 1] === '\n') return pos - 1;
  const ws = words(s, pos).filter((w) => w.start < pos);
  for (let i = ws.length - 1; i >= 0; i--) if (ws[i].word) return ws[i].start;
  return ws.length ? ws[0].start : prevChar(s, pos);
}

export function nextWord(s: string, pos: number): number {
  if (pos >= s.length) return s.length;
  if (s[pos] === '\n') return pos + 1;
  const ws = words(s, pos).filter((w) => w.end > pos);
  for (const w of ws) if (w.word) return w.end;
  return ws.length ? ws[ws.length - 1].end : nextChar(s, pos);
}

/** The word around pos (double-click). */
export function wordAt(s: string, pos: number): [number, number] {
  const ws = words(s, pos);
  const w = ws.find((x) => x.start <= pos && pos < x.end) || ws.find((x) => x.end === pos);
  return w ? [w.start, w.end] : [pos, pos];
}

export function paraAt(s: string, pos: number): [number, number] {
  const a = s.lastIndexOf('\n', pos - 1) + 1;
  let b = s.indexOf('\n', pos);
  if (b < 0) b = s.length;
  return [a, b];
}

// ---- clipboard ----
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function toHtml(f: Flat): string {
  return fromFlat(f).map((p) => '<p>' + p.map((r) => {
    let h = esc(r.t);
    if (r.u) h = '<u>' + h + '</u>';
    if (r.i) h = '<i>' + h + '</i>';
    if (r.b) h = '<b>' + h + '</b>';
    return h;
  }).join('') + '</p>').join('');
}

/** Minimal DOM-like node so this stays testable without a browser. */
export interface HNode { nodeType: number; nodeName: string; data?: string | null; childNodes: ArrayLike<HNode>; getAttribute?(n: string): string | null }
const BLOCK = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE|TR|SECTION|ARTICLE|HEADER|FOOTER|UL|OL|TABLE)$/;
const SKIP = /^(SCRIPT|STYLE|HEAD|TITLE|META|LINK|TEMPLATE|NOSCRIPT|IFRAME|OBJECT|SVG|IMG|VIDEO|AUDIO|CANVAS|BUTTON|INPUT|SELECT|TEXTAREA)$/;

/**
 * Reads pasted HTML (already parsed, inert) into the narrow schema: text, paragraphs, bold,
 * italic, underline. Everything else (fonts, colours, sizes, images, scripts) is dropped.
 */
export function htmlNodeToFlat(root: HNode, limit = 200000): Flat {
  let s = '';
  const m: number[] = [];
  const nl = () => { if (s.length && s[s.length - 1] !== '\n') { s += '\n'; m.push(0); } };
  const walk = (n: HNode, mk: number) => {
    for (let i = 0; i < n.childNodes.length; i++) {
      if (s.length >= limit) return;
      const c = n.childNodes[i];
      if (c.nodeType === 3) {
        const t = cleanText((c.data || '').replace(/[\n\t ]+/g, ' '));
        if (!t || (t === ' ' && (!s.length || s[s.length - 1] === '\n'))) continue;
        s += t; for (let j = 0; j < t.length; j++) m.push(mk);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.nodeName.toUpperCase();
      if (SKIP.test(tag)) continue;
      if (tag === 'BR') { s += '\n'; m.push(0); continue; }
      const style = (c.getAttribute && c.getAttribute('style')) || '';
      let k = mk;
      if (tag === 'B' || tag === 'STRONG' || /font-weight\s*:\s*(bold|[6-9]00)/i.test(style)) k |= B;
      if (/font-weight\s*:\s*(normal|[1-4]00)/i.test(style)) k &= ~B;
      if (tag === 'I' || tag === 'EM' || /font-style\s*:\s*italic/i.test(style)) k |= I;
      if (tag === 'U' || /text-decoration[^;]*underline/i.test(style)) k |= U;
      const block = BLOCK.test(tag);
      if (block) nl();
      walk(c, k);
      if (block) nl();
      if (tag === 'TD' || tag === 'TH') { s += '\t'; m.push(mk); }
    }
  };
  walk(root, 0);
  while (s.endsWith('\n')) { s = s.slice(0, -1); m.pop(); }
  // collapse spaces around paragraph breaks left by the whitespace rule
  return { s: s.slice(0, limit), m: m.slice(0, limit) };
}
