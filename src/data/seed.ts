// The sample workbook: real CO2 data (Our World in Data, CC BY 4.0) with live formulas on top.
import { Doc } from '../state/doc';
import { localKey } from '../engine/address';
import type { Raw } from '../engine/workbook';
import type { Style } from '../engine/format';

export interface Co2Data { source: string; columns: string[]; rows: [string, string, number, number, number][] }

export const DATA_SHEET = 'CO2 by country';

export function buildSeedFrom(data: Co2Data): Doc {
  const doc = new Doc();
  doc.title = 'CO2 emissions by country, 2000 to 2025';
  const wb = doc.wb;
  const s1 = wb.addSheet(DATA_SHEET);
  const s2 = wb.addSheet('By year');
  const s3 = wb.addSheet('Compare');
  const s4 = wb.addSheet('About this data');
  const n = data.rows.length;
  const last = n + 1; // last data row (1-based)
  const q = "'" + DATA_SHEET + "'!";

  // --- data sheet ---
  const c1: [number, number, Raw][] = [];
  ['Country', 'ISO code', 'Year', 'Population', 'CO2 (million t)', 'CO2 per person (t)', 'Change vs year before', 'Lookup key']
    .forEach((h, c) => c1.push([0, c, h]));
  data.rows.forEach((row, i) => {
    const r = i + 1, R = r + 1;
    row.forEach((v, c) => c1.push([r, c, v]));
    c1.push([r, 5, `=ROUND(E${R}*1000000/D${R},2)`]);
    c1.push([r, 6, `=IF(A${R}=A${R - 1},IFERROR(E${R}/E${R - 1}-1,""),"")`]);
    c1.push([r, 7, `=A${R}&" "&C${R}`]);
  });
  wb.load(s1.id, c1);

  // --- by year ---
  const c2: [number, number, Raw][] = [];
  ['Year', 'CO2 (million t)', 'Countries', 'Population', 'CO2 per person (t)', 'Change vs year before'].forEach((h, c) => c2.push([0, c, h]));
  for (let y = 2000; y <= 2025; y++) {
    const r = y - 2000 + 1, R = r + 1;
    c2.push([r, 0, y]);
    c2.push([r, 1, `=SUMIF(${q}$C$2:$C$${last},A${R},${q}$E$2:$E$${last})`]);
    c2.push([r, 2, `=COUNTIF(${q}$C$2:$C$${last},A${R})`]);
    c2.push([r, 3, `=SUMIF(${q}$C$2:$C$${last},A${R},${q}$D$2:$D$${last})`]);
    c2.push([r, 4, `=ROUND(B${R}*1000000/D${R},2)`]);
    c2.push([r, 5, r === 1 ? '' : `=B${R}/B${R - 1}-1`]);
  }
  const tot = 2025 - 2000 + 3; // total row (1-based)
  c2.push([tot - 1, 0, 'Total']);
  c2.push([tot - 1, 1, `=SUM(B2:B${tot - 1})`]);
  c2.push([tot, 0, 'Peak year']);
  c2.push([tot, 1, `=INDEX(A2:A${tot - 1},MATCH(MAX(B2:B${tot - 1}),B2:B${tot - 1},0))`]);
  wb.load(s2.id, c2.filter(([, , v]) => v !== ''));

  // --- compare ---
  const c3: [number, number, Raw][] = [
    [0, 0, 'Type two country names in B2 and C2 (exact names from the data sheet).'],
    [1, 0, 'Country'], [1, 1, 'Finland'], [1, 2, 'India'], [1, 3, 'Ratio'],
    [2, 0, 'Year'], [2, 1, '=B2&" t/person"'], [2, 2, '=C2&" t/person"'], [2, 3, '=B2&" vs "&C2'],
  ];
  for (let y = 2000; y <= 2025; y++) {
    const r = y - 2000 + 3, R = r + 1;
    c3.push([r, 0, y]);
    for (const [c, col] of [[1, 'B'], [2, 'C']] as const)
      c3.push([r, c, `=IF(COUNTIF(${q}$H$2:$H$${last},${col}$2&" "&$A${R})=0,"no data",SUMIF(${q}$H$2:$H$${last},${col}$2&" "&$A${R},${q}$F$2:$F$${last}))`]);
    c3.push([r, 3, `=IFERROR(ROUND(B${R}/C${R},2),"")`]);
  }
  const avgRow = 2025 - 2000 + 4;
  c3.push([avgRow, 0, 'Average']);
  c3.push([avgRow, 1, `=IFERROR(ROUND(AVERAGE(B4:B${avgRow}),2),"no data")`]);
  c3.push([avgRow, 2, `=IFERROR(ROUND(AVERAGE(C4:C${avgRow}),2),"no data")`]);
  c3.push([avgRow + 1, 0, 'Rows found']);
  c3.push([avgRow + 1, 1, `=COUNTIF(${q}$A$2:$A$${last},B2)`]);
  c3.push([avgRow + 1, 2, `=COUNTIF(${q}$A$2:$A$${last},C2)`]);
  wb.load(s3.id, c3);

  // --- about ---
  const notes = [
    'About this sample',
    'This workbook opens with real data so the formula engine has real work to do.',
    'Source: ' + data.source + '.',
    'Rows: ' + n + ' (one per country and year, ' + new Set(data.rows.map((r) => r[0])).size + ' countries, 2000 to 2025). Columns F to H are formulas.',
    'Values are as published by Our World in Data; CO2 is territorial fossil CO2 in million tonnes. Nothing here is invented.',
    '',
    'Things to try',
    'Change a CO2 value on the data sheet: the per-person value, the yearly totals and the comparison update, and the status bar shows how many cells were recalculated.',
    'Type a formula such as =SUM(E2:E27) or =AVERAGE(F2:F27); a list of functions appears while you type.',
    'Make a loop on this sheet: put =B12 in B11 and =B11 in B12. Both cells show #REF! with the message "Circular dependency detected."',
    'Ctrl+Z undoes anything, including deleting a sheet. Press Ctrl+/ for every keyboard shortcut.',
    'Your changes are saved in this browser only (IndexedDB). "Reset sample" in the menu brings the original data back.',
    '',
    'Clone Hackathon build by Touko Ursin, not affiliated with Google. Engine and interface written from scratch.',
  ];
  wb.load(s4.id, notes.map((t, i) => [i, 0, t] as [number, number, Raw]).filter(([, , t]) => t !== ''));

  wb.recalcAll();

  // --- formatting ---
  const head: Style = { b: true, fill: '#eef3f1' };
  const st = (sheet: number, r: number, c: number, s: Style) => doc.sheetUi(sheet).styles.set(localKey(r, c), { ...doc.sheetUi(sheet).styles.get(localKey(r, c)), ...s });
  for (let c = 0; c < 8; c++) st(s1.id, 0, c, head);
  for (let r = 1; r <= n; r++) {
    st(s1.id, r, 3, { fmt: 'integer' });
    st(s1.id, r, 4, { fmt: 'number', dec: 3 });
    st(s1.id, r, 5, { fmt: 'number', dec: 2 });
    st(s1.id, r, 6, { fmt: 'percent', dec: 1 });
    st(s1.id, r, 7, { color: '#6b7280' });
  }
  for (let c = 0; c < 6; c++) st(s2.id, 0, c, head);
  for (let r = 1; r <= tot; r++) {
    st(s2.id, r, 1, { fmt: 'number', dec: 1 });
    st(s2.id, r, 3, { fmt: 'integer' });
    st(s2.id, r, 4, { fmt: 'number', dec: 2 });
    st(s2.id, r, 5, { fmt: 'percent', dec: 1 });
  }
  st(s2.id, tot - 1, 0, { b: true }); st(s2.id, tot - 1, 1, { b: true, fmt: 'number', dec: 1 });
  st(s2.id, tot, 0, { b: true }); st(s2.id, tot, 1, { b: true, fmt: 'auto', dec: undefined, align: 'right' });
  st(s3.id, 0, 0, { i: true, color: '#6b7280' });
  for (let c = 0; c < 4; c++) { st(s3.id, 1, c, { b: true }); st(s3.id, 2, c, head); }
  st(s3.id, 1, 1, { b: true, fill: '#fff7d6' }); st(s3.id, 1, 2, { b: true, fill: '#fff7d6' });
  for (let r = 3; r <= avgRow; r++) { st(s3.id, r, 1, { fmt: 'number', dec: 2 }); st(s3.id, r, 2, { fmt: 'number', dec: 2 }); if (r < avgRow) st(s3.id, r, 3, { fmt: 'number', dec: 2 }); }
  st(s3.id, avgRow, 0, { b: true });
  st(s4.id, 0, 0, { b: true }); st(s4.id, 6, 0, { b: true }); st(s4.id, 13, 0, { i: true, color: '#6b7280' });

  const w = (sheet: number, col: number, px: number) => doc.sheetUi(sheet).widths.set(col, px);
  w(s1.id, 0, 170); w(s1.id, 1, 76); w(s1.id, 2, 64); w(s1.id, 3, 110); w(s1.id, 4, 116); w(s1.id, 5, 132); w(s1.id, 6, 150); w(s1.id, 7, 190);
  w(s2.id, 0, 90); w(s2.id, 1, 130); w(s2.id, 2, 90); w(s2.id, 3, 130); w(s2.id, 4, 136); w(s2.id, 5, 156);
  w(s3.id, 0, 100); w(s3.id, 1, 150); w(s3.id, 2, 150); w(s3.id, 3, 150);
  w(s4.id, 0, 900);
  return doc;
}

export async function buildSeed(): Promise<Doc> {
  const res = await fetch(import.meta.env.BASE_URL + 'data/co2.json');
  if (!res.ok) throw new Error('Could not load the sample data (' + res.status + ').');
  return buildSeedFrom((await res.json()) as Co2Data);
}
