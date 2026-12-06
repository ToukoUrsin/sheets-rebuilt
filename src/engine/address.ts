// A1-style addresses. Rows and columns are 0-based inside the engine.
export const MAX_ROWS = 65536;
export const MAX_COLS = 1024;

export function colToName(col: number): string {
  let s = '';
  let n = col + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function nameToCol(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function cellName(row: number, col: number): string {
  return colToName(col) + (row + 1);
}

/** Parses "B7" or "$B$7" into 0-based row/col; null when not an address. */
export function parseCellName(s: string): { row: number; col: number; absRow: boolean; absCol: boolean } | null {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,6})$/.exec(s);
  if (!m) return null;
  const col = nameToCol(m[2]);
  const row = parseInt(m[4], 10) - 1;
  if (row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLS) return null;
  return { row, col, absCol: m[1] === '$', absRow: m[3] === '$' };
}

/** Cell key inside one sheet: fits 16 bits of row and 10 bits of column. */
export function localKey(row: number, col: number): number {
  return row * MAX_COLS + col;
}
export function keyRow(key: number): number {
  return Math.floor(key / MAX_COLS);
}
export function keyCol(key: number): number {
  return key % MAX_COLS;
}

/** Workbook-wide cell id: sheet id in the high bits. */
const SHEET_STRIDE = MAX_ROWS * MAX_COLS; // 2^26
export function cellId(sheet: number, row: number, col: number): number {
  return sheet * SHEET_STRIDE + row * MAX_COLS + col;
}
export function idSheet(id: number): number {
  return Math.floor(id / SHEET_STRIDE);
}
export function idRow(id: number): number {
  return Math.floor((id % SHEET_STRIDE) / MAX_COLS);
}
export function idCol(id: number): number {
  return id % MAX_COLS;
}

/** Sheet names that need quotes in formulas ('My Sheet'!A1). */
export function quoteSheetName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !parseCellName(name) ? name : "'" + name.replace(/'/g, "''") + "'";
}
