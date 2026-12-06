// The interface's commands, without a browser: undo/redo, paste, fill, sheets.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { App, parseTsv, shiftFormula } from '../src/state/app';
import { buildSeedFrom, Co2Data } from '../src/data/seed';
import { CellError } from '../src/engine/values';

const data = JSON.parse(readFileSync(new URL('../public/data/co2.json', import.meta.url), 'utf8')) as Co2Data;

let a: App;
const v = (r: number, c: number) => { const x = a.doc.wb.value(a.sheet, r, c); return x instanceof CellError ? x.code : x; };
const type = (r: number, c: number, text: string) => { a.select(r, c); a.startEdit('cell', text); a.commitEdit(); };

beforeEach(() => {
  a = new App();
  a.doc = buildSeedFrom(data);
  a.sheet = a.doc.wb.sheets[0].id;
  a.mode = 'ready';
});

describe('sample workbook', () => {
  it('opens with the real data and live formulas', () => {
    expect(a.doc.wb.sheets.map((s) => s.name)).toEqual(['CO2 by country', 'By year', 'Compare', 'About this data']);
    expect(a.raw(1, 0)).toBe('Afghanistan');
    expect(a.raw(1, 5)).toBe('=ROUND(E2*1000000/D2,2)');
    expect(v(1, 5)).toBeCloseTo((1.065 * 1e6) / 20130334, 2);
  });
  it('an edit recalculates only its dependents, and the totals follow', () => {
    const by = a.doc.wb.sheets[1].id;
    const before = a.doc.wb.value(by, 1, 1) as number; // 2000 total
    type(1, 4, '101.065'); // Afghanistan 2000 + 100
    expect(a.recalc.recomputed).toBeGreaterThan(3);
    expect(a.recalc.recomputed).toBeLessThan(400);
    expect((a.doc.wb.value(by, 1, 1) as number) - before).toBeCloseTo(100, 6);
  });
});

describe('undo and redo', () => {
  it('undoes edits, formatting and sheet deletion exactly', () => {
    const by = a.doc.wb.sheets[1].id;
    const formula = a.doc.wb.get(by, 1, 1)!.raw;
    type(1, 4, '5');
    a.setStyle({ b: true }, 'Bold');
    a.deleteSheet(a.doc.wb.sheets[0].id);
    expect(String(a.doc.wb.get(by, 1, 1)!.raw)).toContain('#REF!');
    a.undo(); // sheet back, formulas back
    expect(a.doc.wb.get(by, 1, 1)!.raw).toBe(formula);
    expect(a.doc.wb.sheets.length).toBe(4);
    a.undo(); // bold
    expect(a.style(1, 4)?.b).toBeUndefined();
    a.undo(); // value
    expect(a.raw(1, 4)).toBe(1.065);
    a.redo(); a.redo();
    expect(a.raw(1, 4)).toBe('5');
    expect(a.style(1, 4)?.b).toBe(true);
  });
  it('a new edit clears the redo stack', () => {
    type(1, 4, '1'); a.undo(); type(1, 4, '2');
    expect(a.history.canRedo()).toBe(false);
  });
});

describe('clipboard', () => {
  it('parses tab-separated text with quotes', () => {
    expect(parseTsv('a\tb\n"x\ty"\t"say ""hi"""\r\n')).toEqual([['a', 'b'], ['x\ty', 'say "hi"']]);
  });
  it('shifts relative references and keeps absolute ones', () => {
    expect(shiftFormula('=A1+$B$2+C$3+$D4', 2, 1)).toBe('=B3+$B$2+D$3+$D6');
    expect(shiftFormula('=A1', -5, 0)).toBe('=#REF!');
  });
  it('copy and paste inside the sheet moves formulas with the target', () => {
    a.switchSheet(a.doc.wb.sheets[3].id);
    type(20, 0, '2'); type(20, 1, '=A21*10');
    a.sel = { r1: 20, c1: 0, r2: 20, c2: 1, ar: 20, ac: 0 };
    const t = a.copyText(false);
    a.select(30, 2);
    a.paste(t);
    expect(a.raw(30, 3)).toBe('=C31*10');
    expect(v(30, 3)).toBe(20);
  });
  it('cut and paste moves the cells', () => {
    a.switchSheet(a.doc.wb.sheets[3].id);
    type(20, 0, '7');
    a.select(20, 0);
    const t = a.copyText(true);
    a.select(25, 4);
    a.paste(t);
    expect(a.raw(20, 0)).toBeNull();
    expect(v(25, 4)).toBe(7);
  });
});

describe('fill handle', () => {
  it('continues a number series and copies formulas down', () => {
    a.switchSheet(a.doc.wb.sheets[3].id);
    type(20, 0, '10'); type(21, 0, '20');
    a.sel = { r1: 20, c1: 0, r2: 21, c2: 0, ar: 20, ac: 0 };
    a.setFillPreview(24, 0); a.applyFill();
    expect([22, 23, 24].map((r) => v(r, 0))).toEqual([30, 40, 50]);
    type(20, 1, '=A21/10');
    a.sel = { r1: 20, c1: 1, r2: 20, c2: 1, ar: 20, ac: 1 };
    a.setFillPreview(24, 1); a.applyFill();
    expect(a.raw(24, 1)).toBe('=A25/10');
    expect(v(24, 1)).toBe(5);
  });
});

describe('sheets', () => {
  it('rejects bad and duplicate names', () => {
    const id = a.doc.wb.sheets[0].id;
    expect(a.renameSheet(id, 'By year')).toMatch(/already exists/);
    expect(a.renameSheet(id, 'a:b')).toMatch(/can not contain/);
    expect(a.renameSheet(id, '   ')).toMatch(/empty/);
  });
  it('keeps at least one sheet', () => {
    for (const s of [...a.doc.wb.sheets].slice(1)) a.deleteSheet(s.id);
    a.deleteSheet(a.doc.wb.sheets[0].id);
    expect(a.doc.wb.sheets.length).toBe(1);
  });
});

describe('saved documents', () => {
  it('serialize and restore give the same values', async () => {
    type(1, 4, '3');
    const { Doc } = await import('../src/state/doc');
    const copy = Doc.restore(JSON.parse(JSON.stringify(a.doc.serialize(a.sheet))));
    const by = a.doc.wb.sheets[1].id;
    expect(copy.wb.value(by, 1, 1)).toBe(a.doc.wb.value(by, 1, 1));
    expect(copy.title).toBe(a.doc.title);
  });
});
