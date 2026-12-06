// Incremental recalculation vs recomputing every formula, on real edits to the sample workbook.
// Run with: BENCH=1 npx vitest run tests/bench.test.ts  (writes numbers.json)
import { it, expect } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import { buildSeedFrom, Co2Data } from '../src/data/seed';
import type { Workbook } from '../src/engine/workbook';
import { FUNCTION_NAMES } from '../src/engine/functions';

const RUN = !!process.env.BENCH;
const root = new URL('../', import.meta.url);
const data = JSON.parse(readFileSync(new URL('public/data/co2.json', root), 'utf8')) as Co2Data;

function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function bootstrap(xs: number[], stat: (s: number[]) => number, rand: () => number, n = 10000): [number, number] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) { const s = xs.map(() => xs[Math.floor(rand() * xs.length)]); out.push(stat(s)); }
  out.sort((a, b) => a - b);
  return [out[Math.floor(n * 0.025)], out[Math.floor(n * 0.975)]];
}
function snapshot(wb: Workbook) {
  const vals: unknown[] = [];
  for (const s of wb.sheets) for (const c of s.cells.values()) if (c.ast) vals.push(typeof c.value === 'object' && c.value ? String((c.value as { code: string }).code) : c.value);
  return vals;
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;

it.runIf(RUN)('benchmark: incremental vs full recalculation', () => {
  const t0 = performance.now();
  const doc = buildSeedFrom(data);
  const openMs = performance.now() - t0;
  const wb = doc.wb;
  const sheet = wb.sheets[0].id;
  const formulas = wb.sheets.reduce((n, s) => n + [...s.cells.values()].filter((c) => c.ast).length, 0);
  const rand = rng(2027);
  const edit = () => {
    const row = 1 + Math.floor(rand() * data.rows.length);
    const old = wb.get(sheet, row, 4)!.raw as number;
    return { row, raw: Math.round(old * (0.8 + 0.4 * rand()) * 1000) / 1000 };
  };
  for (let i = 0; i < 8; i++) { const e = edit(); wb.set([{ sheet, row: e.row, col: 4, raw: e.raw }]); wb.recalcEverything(); } // warm-up

  const N = 40;
  const inc: number[] = [], full: number[] = [], cells: number[] = [];
  let mismatches = 0, fullCells = 0;
  for (let i = 0; i < N; i++) {
    const e = edit();
    const a = performance.now();
    const st = wb.set([{ sheet, row: e.row, col: 4, raw: e.raw }]);
    inc.push(performance.now() - a);
    cells.push(st.recomputed);
    const after = snapshot(wb);
    const b = performance.now();
    const fs = wb.recalcEverything();
    full.push(performance.now() - b);
    fullCells = fs.recomputed;
    const again = snapshot(wb);
    if (after.length !== again.length || after.some((x, j) => x !== again[j])) mismatches++;
  }
  const brand = rng(7);
  const ratio = (idx: number[]) => median(idx.map((i) => full[i])) / median(idx.map((i) => inc[i]));
  const idx = inc.map((_, i) => i);
  const ratioCi = bootstrap(idx, (s) => ratio(s), brand);

  let oracle: { cases: number; matched: number } | null = null;
  const res = new URL('tests/oracle/out/results.json', root);
  if (existsSync(res)) {
    const r = JSON.parse(readFileSync(res, 'utf8'));
    oracle = { cases: r.total ?? r.cases ?? r.results?.length, matched: r.passed };
  }
  let tests: { files: number; passed: number; failed: number } | null = null;
  const vj = new URL('tests/out/vitest.json', root);
  if (existsSync(vj)) {
    const r = JSON.parse(readFileSync(vj, 'utf8'));
    tests = { files: r.testResults?.length, passed: r.numPassedTests, failed: r.numFailedTests };
  }

  // browser suites (tests/e2e/*.py) write their results to tests/out; they are folded in here
  const rj = (f: string) => { const u = new URL('tests/out/' + f, root); return existsSync(u) ? JSON.parse(readFileSync(u, 'utf8')) : null; };
  const engines = ['chromium', 'webkit', 'firefox'].map((e) => rj('hostile-' + e + '.json')).filter(Boolean);
  const nice: Record<string, string> = { chromium: 'Chromium', webkit: 'WebKit', firefox: 'Firefox' };
  const pdf = rj('pdf.json'), linked = rj('linked.json');
  const slides = {
    suite: engines.length ? { cases: Math.max(...engines.map((e) => e.results.length)), passed: engines.reduce((a, e) => a + e.passed, 0), total: engines.reduce((a, e) => a + e.total, 0), engines: engines.map((e) => nice[e.engine] + ' ' + String(e.version).split('.')[0]) } : undefined,
    pdf: pdf ? { words: pdf.words, within1px: pdf.within1px, unmatched: pdf.unmatched, maxOff: pdf.maxDy } : undefined,
    linked: linked ? { edits: linked.edits, bars: linked.bars, tableCells: linked.tableCells ?? 0, mismatches: linked.mismatches } : undefined,
  };

  const out = {
    generatedAt: new Date().toISOString(),
    machine: { node: process.version, cpu: os.cpus()[0]?.model ?? 'unknown', cores: os.cpus().length },
    dataset: { rows: data.rows.length, countries: new Set(data.rows.map((r) => r[0])).size, years: '2000-2025', source: data.source },
    workbook: { formulas, sheets: wb.sheets.length, openMs: r3(openMs) },
    functions: FUNCTION_NAMES.length,
    edits: N,
    incremental: { medianMs: r3(median(inc)), ci95: bootstrap(inc, median, brand).map(r3), medianCells: median(cells), maxCells: Math.max(...cells) },
    full: { medianMs: r3(median(full)), ci95: bootstrap(full, median, brand).map(r3), cells: fullCells },
    speedup: { median: r3(ratio(idx)), ci95: ratioCi.map(r3) },
    mismatches,
    oracle,
    tests,
    slides,
  };
  writeFileSync(new URL('numbers.json', root), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(out, null, 2));
  expect(mismatches).toBe(0);
}, 300000);
