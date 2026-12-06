// Unit tests for the slide editor's text model, its HTML paste reader, snapping and the sheet links.
import { describe, it, expect } from 'vitest';
import { B, I, U, toFlat, fromFlat, plainText, cleanText, splice, plainFlat, slice, markAt, toggleMark, hasMark, prevChar, nextChar, snapChar, prevWord, nextWord, wordAt, paraAt, toHtml, htmlNodeToFlat, type HNode, type Paras } from '../src/slides/text';
import { bestSnap, validDeck, text, para } from '../src/slides/model';
import { parseRange, readChart, readTable, sameChart, CHART_MAX } from '../src/slides/linked';
import { buildSeedFrom, type Co2Data } from '../src/data/seed';

const P: Paras = [[{ t: 'Hello ' }, { t: 'bold', b: true }], [{ t: 'x', i: true, u: true }]];

describe('flat text model', () => {
  it('round-trips paragraphs and marks', () => {
    const f = toFlat(P);
    expect(f.s).toBe('Hello bold\nx');
    expect(f.m[6]).toBe(B);
    expect(f.m[11]).toBe(I | U);
    expect(fromFlat(f)).toEqual(P);
  });
  it('merges neighbouring runs with the same marks', () => {
    expect(fromFlat({ s: 'ab', m: [B, B] })).toEqual([[{ t: 'ab', b: true }]]);
  });
  it('keeps an empty paragraph', () => {
    expect(fromFlat(toFlat([[{ t: 'a' }], [{ t: '' }], [{ t: 'b' }]]))).toEqual([[{ t: 'a' }], [{ t: '' }], [{ t: 'b' }]]);
    expect(fromFlat({ s: '', m: [] })).toEqual([[{ t: '' }]]);
  });
  it('splices, slices and reads plain text', () => {
    const f = toFlat(P);
    const g = splice(f, 0, 5, plainFlat('Bye', 0));
    expect(plainText(fromFlat(g))).toBe('Bye bold\nx');
    expect(slice(f, 6, 10)).toEqual({ s: 'bold', m: [B, B, B, B] });
  });
  it('typing after bold text continues bold, at a paragraph start takes the next mark', () => {
    const f = toFlat(P);
    expect(markAt(f, 10)).toBe(B);
    expect(markAt(f, 11)).toBe(I | U);
  });
  it('toggles a mark on and off over a range, skipping newlines', () => {
    const f = toFlat(P);
    const on = toggleMark(f, 0, 12, U);
    expect(hasMark(on, 0, 12, U)).toBe(true);
    expect(on.m[10] & U).toBe(0);
    const off = toggleMark(on, 0, 12, U);
    expect(hasMark(off, 0, 5, U)).toBe(false);
  });
  it('cleans control characters and normalises line breaks', () => {
    expect(cleanText('a\r\nb\u0000c\u2028d')).toBe('a\nbc\nd');
  });
});

describe('characters and words', () => {
  const fam = '👩‍👩‍👧', flag = '🇫🇮';
  it('moves over an emoji ZWJ sequence and a flag as one character', () => {
    const s = 'a' + fam + flag + 'b';
    expect(nextChar(s, 1)).toBe(1 + fam.length);
    expect(nextChar(s, 1 + fam.length)).toBe(1 + fam.length + flag.length);
    expect(prevChar(s, s.length - 1)).toBe(1 + fam.length);
    expect(snapChar(s, 3)).toBe(1);
  });
  it('moves over combining marks', () => {
    const s = 'e\u0301x';
    expect(nextChar(s, 0)).toBe(2);
  });
  it('jumps by words and finds the word under the caret', () => {
    const s = 'alpha beta, gamma';
    expect(nextWord(s, 0)).toBe(5);
    expect(prevWord(s, s.length)).toBe(12);
    expect(wordAt(s, 7)).toEqual([6, 10]);
  });
  it('finds the paragraph under the caret', () => {
    expect(paraAt('one\ntwo\nthree', 5)).toEqual([4, 7]);
  });
});

// a tiny stand-in for a parsed DOM tree
const el = (name: string, kids: HNode[], attrs: Record<string, string> = {}): HNode => ({ nodeType: 1, nodeName: name, childNodes: kids, getAttribute: (n) => attrs[n] ?? null });
const tx = (data: string): HNode => ({ nodeType: 3, nodeName: '#text', data, childNodes: [] });

describe('HTML paste reader', () => {
  it('keeps bold, italic, underline and paragraphs', () => {
    const root = el('BODY', [el('P', [el('B', [tx('Bold')]), tx(' and '), el('EM', [tx('it')]), el('SPAN', [tx('S')], { style: 'font-weight:700' })]), el('DIV', [el('U', [tx('Two')])])]);
    const f = htmlNodeToFlat(root);
    expect(f.s).toBe('Bold and itS\nTwo');
    expect(fromFlat(f)).toEqual([[{ t: 'Bold', b: true }, { t: ' and ' }, { t: 'it', i: true }, { t: 'S', b: true }], [{ t: 'Two', u: true }]]);
  });
  it('drops scripts, styles and images', () => {
    const root = el('BODY', [el('STYLE', [tx('p{}')]), tx('a'), el('SCRIPT', [tx('alert(1)')]), el('IMG', [], { src: 'x' }), tx('b')]);
    expect(htmlNodeToFlat(root).s).toBe('ab');
  });
  it('turns <br> into a paragraph break and stops at the limit', () => {
    expect(htmlNodeToFlat(el('BODY', [tx('a'), el('BR', []), tx('b')])).s).toBe('a\nb');
    expect(htmlNodeToFlat(el('BODY', [tx('x'.repeat(50))]), 10).s.length).toBeLessThanOrEqual(10);
  });
  it('writes HTML a word processor reads back', () => {
    const h = toHtml(toFlat([[{ t: 'a<' }, { t: 'B', b: true }]]));
    expect(h).toContain('a&lt;');
    expect(h).toContain('<b>B</b>');
  });
});

describe('snapping and deck checks', () => {
  it('snaps to the nearest target within the threshold', () => {
    expect(bestSnap([100, 150], [104, 300], 6)).toEqual({ d: 4, at: 104 });
    expect(bestSnap([100], [120], 6)).toBeNull();
  });
  it('rejects broken decks read from storage', () => {
    expect(validDeck({ v: 1, title: 't', slides: [{ id: 'a', bg: '#fff', els: [text(0, 0, 10, 10, [para('x')])] }] })).toBe(true);
    expect(validDeck({ v: 2, slides: [] })).toBe(false);
    expect(validDeck(null)).toBe(false);
  });
});

const data: Co2Data = { source: 'test', columns: [], rows: [] };
for (let y = 2000; y <= 2025; y++) {
  data.rows.push(['Finland', 'FIN', y, 5_000_000, 50 - y + 2000]);
  data.rows.push(['India', 'IND', y, 1_000_000_000, 1000 + y - 2000]);
}

describe('links to the spreadsheet', () => {
  const doc = buildSeedFrom(data);
  it('parses ranges', () => {
    expect(parseRange('A3:C29')).toEqual({ r1: 2, c1: 0, r2: 28, c2: 2 });
    expect(parseRange('c29:a3')).toEqual({ r1: 2, c1: 0, r2: 28, c2: 2 });
    expect(parseRange('nope')).toBeNull();
  });
  it('reads a chart: header row names the series, first column labels the rows', () => {
    const g = readChart(doc, { sheet: 'Compare', range: 'A3:C29' });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    expect(g.snap.labels[0]).toBe('2000');
    expect(g.snap.series.map((s) => s.name)).toEqual(['Finland t/person', 'India t/person']);
    expect(g.snap.series[0].values[0]).toBe(10); // 50 Mt / 5 M people
    expect(g.snap.series[1].values[25]).toBe(1.03);
  });
  it('follows edits to the sheet and reports the change', () => {
    const a = readChart(doc, { sheet: 'Compare', range: 'A3:C29' });
    doc.wb.set([{ sheet: doc.wb.sheets.find((s) => s.name === 'Compare')!.id, row: 1, col: 1, raw: 'India' }]);
    const b = readChart(doc, { sheet: 'Compare', range: 'A3:C29' });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(sameChart(a.snap, b.snap)).toBe(false);
      expect(b.snap.series[0].values).toEqual(b.snap.series[1].values);
    }
  });
  it('gives a clear error for a missing sheet, a bad range and a range too big', () => {
    const m = readChart(doc, { sheet: 'Gone', range: 'A1:B2' });
    expect(m.ok).toBe(false);
    expect(readChart(doc, { sheet: 'Compare', range: 'A1:A9' }).ok).toBe(false);
    expect(readChart(doc, { sheet: 'Compare', range: 'A1:C' + (CHART_MAX.rows + 5) }).ok).toBe(false);
  });
  it('reads a table with a separate header row, as the sheet displays it', () => {
    const g = readTable(doc, { sheet: 'Compare', range: 'A24:D29', header: 'A3:D3' });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    expect(g.snap.head[0]).toBe('Year');
    expect(g.snap.rows.length).toBe(6);
    expect(g.snap.rows[5][0]).toBe('2025');
  });
});
