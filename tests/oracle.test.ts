// Runs the held-out cases through the engine and compares with LibreOffice's answers.
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Workbook } from '../src/engine/workbook';
import { parseCellName } from '../src/engine/address';
import { isError, CellError } from '../src/engine/values';

type Case = { id: string; note: string; sheets: Record<string, Record<string, string | number | boolean>>; check: [string, string][] };
const cases: Case[] = JSON.parse(readFileSync(new URL('./oracle/cases.json', import.meta.url), 'utf8'));
const expected: Record<string, unknown[]> = JSON.parse(readFileSync(new URL('./oracle/expected.json', import.meta.url), 'utf8'));

function same(got: unknown, want: unknown): boolean {
  if (want !== null && typeof want === 'object' && 'error' in (want as object)) {
    if (!isError(got)) return false;
    const w = (want as { error: string }).error;
    const g = got as CellError;
    if (w === 'CIRCULAR') return g.message.startsWith('Circular');
    if (w.startsWith('Err:')) return true; // LibreOffice-specific code: any error counts
    return g.code === w;
  }
  if (want === null) return got === null || got === '';
  if (typeof want === 'number') {
    if (typeof got !== 'number') return false;
    return Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want));
  }
  return got === want;
}

export function runCase(c: Case) {
  const wb = new Workbook();
  const ids: Record<string, number> = {};
  for (const name of Object.keys(c.sheets)) ids[name] = wb.addSheet(name).id;
  for (const [name, cells] of Object.entries(c.sheets)) {
    const list: [number, number, string | number | boolean][] = [];
    for (const [ref, raw] of Object.entries(cells)) {
      const a = parseCellName(ref)!;
      list.push([a.row, a.col, raw]);
    }
    wb.load(ids[name], list);
  }
  wb.recalcAll();
  return c.check.map(([s, ref]) => {
    const a = parseCellName(ref)!;
    return wb.value(ids[s], a.row, a.col);
  });
}

describe('held-out formula cases vs LibreOffice Calc', () => {
  const results: { id: string; ok: boolean; got: unknown[]; want: unknown[] }[] = [];
  for (const c of cases) {
    it(c.id, () => {
      let got: unknown[];
      const t = Date.now();
      got = runCase(c);
      expect(Date.now() - t).toBeLessThan(2000); // never hangs
      const want = expected[c.id];
      const ok = got.length === want.length && got.every((g, i) => same(g, want[i]));
      results.push({ id: c.id, ok, got: got.map((g) => (isError(g) ? { error: (g as CellError).code, message: (g as CellError).message } : g)), want });
      if (process.env.ORACLE_STRICT) expect(ok).toBe(true);
    });
  }
  it('writes the summary', () => {
    mkdirSync(new URL('./oracle/out/', import.meta.url), { recursive: true });
    const passed = results.filter((r) => r.ok).length;
    writeFileSync(new URL('./oracle/out/results.json', import.meta.url), JSON.stringify({ passed, total: results.length, failures: results.filter((r) => !r.ok) }, null, 1));
    expect(results.length).toBe(cases.length);
  });
});
