// Linked charts and tables: the deck reads the spreadsheet document of Sheets, rebuilt
// (same origin, same IndexedDB, same formula engine) and keeps a snapshot until you press Update.
import { Doc } from '../state/doc';
import { loadDoc, onOtherTabSave } from '../state/persist';
import { buildSeed } from '../data/seed';
import { parseCellName, localKey } from '../engine/address';
import { display } from '../engine/format';
import type { ChartSnap, Link, TableSnap } from './model';

let docP: Promise<Doc> | null = null;
/** The current spreadsheet: what Sheets saved in this browser, else the sample it opens with. */
export function sheetsDoc(refresh = false): Promise<Doc> {
  if (!docP || refresh) {
    docP = loadDoc().catch(() => null).then((d) => (d ? Doc.restore(d) : buildSeed()));
    docP.catch(() => { docP = null; });
  }
  return docP;
}

let seedP: Promise<Doc> | null = null;
/** the sample workbook as shipped, for the built-in dossier's first snapshot */
export function seedDoc(): Promise<Doc> {
  if (!seedP) { seedP = buildSeed(); seedP.catch(() => { seedP = null; }); }
  return seedP;
}

export function onSheetsSaved(fn: () => void) { return onOtherTabSave(() => fn()); }

export interface Rect { r1: number; c1: number; r2: number; c2: number }
export function parseRange(s: string): Rect | null {
  const [a, b = a] = s.trim().toUpperCase().split(':');
  const p = parseCellName(a), q = parseCellName(b);
  if (!p || !q) return null;
  return { r1: Math.min(p.row, q.row), c1: Math.min(p.col, q.col), r2: Math.max(p.row, q.row), c2: Math.max(p.col, q.col) };
}

type Got<T> = { ok: true; snap: T } | { ok: false; error: string };

function sheetOf(doc: Doc, link: Link) {
  const s = doc.wb.sheetByName(link.sheet);
  if (!s) return { error: 'The sheet "' + link.sheet + '" is not in the spreadsheet any more.' };
  const r = parseRange(link.range);
  if (!r) return { error: '"' + link.range + '" is not a range like A1:C10.' };
  return { id: s.id, r };
}

function cellText(doc: Doc, sheet: number, row: number, col: number): string {
  return display(doc.wb.value(sheet, row, col), doc.sheetUi(sheet).styles.get(localKey(row, col))).text;
}

export const CHART_MAX = { rows: 60, series: 6 };
export function readChart(doc: Doc, link: Link): Got<ChartSnap> {
  const s = sheetOf(doc, link);
  if ('error' in s) return { ok: false, error: s.error! };
  const { id, r } = s;
  if (r.c2 - r.c1 < 1) return { ok: false, error: 'A chart needs a label column and at least one value column.' };
  if (r.r2 - r.r1 < 1) return { ok: false, error: 'A chart needs a header row and at least one row of values.' };
  if (r.r2 - r.r1 > CHART_MAX.rows || r.c2 - r.c1 > CHART_MAX.series) return { ok: false, error: 'Charts take up to ' + CHART_MAX.rows + ' rows and ' + CHART_MAX.series + ' value columns.' };
  const labels: string[] = [];
  for (let row = r.r1 + 1; row <= r.r2; row++) labels.push(cellText(doc, id, row, r.c1));
  const series: ChartSnap['series'] = [];
  for (let col = r.c1 + 1; col <= r.c2; col++) {
    const values: (number | null)[] = [];
    for (let row = r.r1 + 1; row <= r.r2; row++) { const v = doc.wb.value(id, row, col); values.push(typeof v === 'number' && isFinite(v) ? v : null); }
    series.push({ name: cellText(doc, id, r.r1, col), values });
  }
  return { ok: true, snap: { labels, series, at: Date.now() } };
}

export const TABLE_MAX = { rows: 20, cols: 8 };
export function readTable(doc: Doc, link: Link): Got<TableSnap> {
  const s = sheetOf(doc, link);
  if ('error' in s) return { ok: false, error: s.error! };
  const { id, r } = s;
  if (r.r2 - r.r1 >= TABLE_MAX.rows || r.c2 - r.c1 >= TABLE_MAX.cols) return { ok: false, error: 'Tables take up to ' + TABLE_MAX.rows + ' rows and ' + TABLE_MAX.cols + ' columns.' };
  const head: string[] = [];
  const h = link.header ? parseRange(link.header) : null;
  if (h) for (let col = r.c1; col <= r.c2; col++) head.push(cellText(doc, id, h.r1, col));
  const rows: string[][] = [];
  for (let row = r.r1; row <= r.r2; row++) { const line: string[] = []; for (let col = r.c1; col <= r.c2; col++) line.push(cellText(doc, id, row, col)); rows.push(line); }
  return { ok: true, snap: { head, rows, at: Date.now() } };
}

export function sameChart(a?: ChartSnap, b?: ChartSnap): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify([a.labels, a.series]) === JSON.stringify([b.labels, b.series]);
}
export function sameTable(a?: TableSnap, b?: TableSnap): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify([a.head, a.rows]) === JSON.stringify([b.head, b.rows]);
}
