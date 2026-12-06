// The app controller: selection, editing, commands, undo/redo and saving. React reads it via useApp().
import { Doc, SavedDoc } from './doc';
import { History, Entry, Patch, Sel } from './history';
import { loadDoc, saveDoc, clearDoc, announceSave, onOtherTabSave } from './persist';
import { Raw, RecalcStats, isFormula } from '../engine/workbook';
import { localKey, keyRow, keyCol, parseCellName, quoteSheetName, MAX_ROWS, MAX_COLS } from '../engine/address';
import { canPoint } from '../ui/formulaText';
import { parseTyped } from '../engine/values';
import { parseFormula } from '../engine/parser';
import { print } from '../engine/refs';
import type { Style } from '../engine/format';
import { buildSeed } from '../data/seed';

export interface Editing { sheet: number; r: number; c: number; text: string; source: 'cell' | 'bar'; fresh: boolean }
export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
interface Clip { sheet: number; r1: number; c1: number; r2: number; c2: number; cut: boolean; raws: (Raw | null)[][]; styles: (Style | undefined)[][]; text: string }

export function shiftFormula(raw: Raw, dr: number, dc: number): Raw {
  if (!isFormula(raw) || (dr === 0 && dc === 0)) return raw;
  try {
    return '=' + print(parseFormula(raw.slice(1)), { dr, dc });
  } catch {
    return raw;
  }
}

export function rawToText(raw: Raw | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'boolean') return raw ? 'TRUE' : 'FALSE';
  return String(raw);
}

/** Splits clipboard text (tab-separated, quotes allowed) into rows of cells. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', i = 0, quoted = false;
  const t = text.replace(/\r\n?/g, '\n');
  while (i < t.length) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (ch === '"') { quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

const STASH = 'sheets-clone-unsaved';

export class App {
  doc = new Doc();
  history = new History();
  mode: 'loading' | 'ready' | 'error' = 'loading';
  loadError = '';
  sheet = 1;
  sel: Sel = { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 };
  editing: Editing | null = null;
  save: SaveState = 'idle';
  saveError = '';
  otherTabChanged = false;
  recalc: RecalcStats = { recomputed: 0, ms: 0, cycles: 0 };
  /** 'open' while the status bar shows the first full calculation */
  recalcKind: 'open' | 'edit' = 'open';
  toast: { id: number; text: string } | null = null;
  dialog: 'shortcuts' | 'about' | null = null;
  fill: { r1: number; c1: number; r2: number; c2: number } | null = null;
  clip: Clip | null = null;
  version = 0;
  /** where the formula input should put its caret after a programmatic change */
  pendingCaret: number | null = null;
  /** the reference inserted by the last click in point mode (replaced by the next click or drag) */
  pointRef: { start: number; end: number; r: number; c: number } | null = null;
  /** set by the grid: moves keyboard focus back to the sheet */
  focusGrid: () => void = () => {};
  private listeners = new Set<() => void>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  // cell writes not yet in IndexedDB: kept so a reload or close in the save window cannot lose them (see stash)
  private journal: [sheet: number, row: number, col: number, raw: Raw | null][] = [];
  private base = 0; // savedAt of the copy in IndexedDB that the journal applies to
  private dirtySince = 0;

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  emit() { this.version++; this.listeners.forEach((f) => f()); }

  // ---------- loading ----------
  private inited = false;
  async init() {
    if (this.inited) return;
    this.inited = true;
    onOtherTabSave(() => { this.otherTabChanged = true; this.emit(); });
    let saved: SavedDoc | null = null;
    try {
      saved = await loadDoc();
    } catch (e) {
      this.save = 'error';
      this.saveError = 'This browser is not letting the page store data, so changes stay only until you close the tab.';
    }
    try {
      if (saved) {
        this.base = saved.savedAt;
        this.doc = Doc.restore(saved);
        this.sheet = this.doc.wb.sheet(saved.active) ? saved.active : this.doc.wb.sheets[0].id;
        this.save = 'saved';
      } else {
        this.doc = await buildSeed();
        this.sheet = this.doc.wb.sheets[0].id;
      }
      this.recalc = this.doc.wb.lastStats;
      this.mode = 'ready';
      this.replayStash();
      // /sheets#Compare!A3:C29 (from a linked chart in the deck) opens on that range
      if (typeof location !== 'undefined' && location.hash.length > 1) { try { this.goTo(decodeURIComponent(location.hash.slice(1))); } catch { /* bad hash: ignore */ } }
    } catch (e) {
      this.mode = 'error';
      this.loadError = (e as Error).message || String(e);
    }
    this.emit();
  }

  async resetDemo() {
    this.editing = null;
    try { await clearDoc(); } catch { /* storage unavailable: still reset in memory */ }
    this.doc = await buildSeed();
    this.history = new History();
    this.sheet = this.doc.wb.sheets[0].id;
    this.sel = { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 };
    this.recalc = this.doc.wb.lastStats;
    this.otherTabChanged = false;
    this.notify('Back to the original sample data.');
    this.changed();
  }

  // ---------- saving ----------
  private changed() {
    if (!this.dirtySince) this.dirtySince = Date.now();
    if (this.save !== 'error') this.save = 'saving';
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 400);
    this.emit();
  }

  /** "Keep this one" on the two-tab banner: this tab's copy wins and saving resumes. */
  keepThisCopy() {
    this.otherTabChanged = false;
    if (this.pausedWrite) { this.pausedWrite = false; void this.flush(); } else this.emit();
  }
  private pausedWrite = false;

  async flush() {
    this.saveTimer = null;
    // another tab saved since this one loaded: never overwrite it silently, wait for the person to choose
    if (this.otherTabChanged) { this.pausedWrite = true; this.emit(); return; }
    const data = this.doc.serialize(this.sheet);
    const upto = this.journal.length;
    try {
      await saveDoc(data);
      this.journal.splice(0, upto); this.base = data.savedAt;
      try { if (this.journal.length) this.stash(); else localStorage.removeItem(STASH); } catch { /* storage blocked */ }
      announceSave(data.savedAt);
      this.save = 'saved';
      this.saveError = '';
    } catch (e) {
      this.save = 'error';
      this.saveError = 'Could not save in this browser (' + ((e as Error).message || 'storage error') + '). Your changes stay until you close the tab.';
    }
    this.dirtySince = 0;
    this.emit();
  }

  /** Called on pagehide and beforeunload: the cell writes still on their way to IndexedDB go to localStorage at once
   *  (synchronous), and the next load replays them onto the copy they were made against. */
  stash() {
    if (!this.journal.length) return;
    try { localStorage.setItem(STASH, JSON.stringify({ base: this.base, cells: this.journal })); } catch { /* storage blocked or full */ }
  }
  private replayStash() {
    let j: { base: number; cells: [number, number, number, Raw | null][] } | null = null;
    try { const s = localStorage.getItem(STASH); j = s ? JSON.parse(s) : null; localStorage.removeItem(STASH); } catch { return; }
    if (!j || j.base !== this.base || !Array.isArray(j.cells) || !j.cells.length) return;
    const ok = j.cells.filter(([sh]) => this.doc.wb.sheet(sh));
    if (!ok.length) return;
    this.recalc = this.doc.wb.set(ok.map(([sheet, row, col, raw]) => ({ sheet, row, col, raw })));
    this.journal.push(...ok);
    this.changed();
  }

  hasUnsaved() { return this.save === 'saving' || this.saveTimer !== null; }

  notify(text: string) {
    const id = Date.now();
    this.toast = { id, text };
    setTimeout(() => { if (this.toast?.id === id) { this.toast = null; this.emit(); } }, 3200);
    this.emit();
  }

  // ---------- geometry ----------
  rowCount(sheet = this.sheet) { return Math.min(MAX_ROWS, Math.max(1000, this.doc.wb.extent(sheet).rows + 101)); }
  colCount(sheet = this.sheet) { return Math.min(MAX_COLS, Math.max(26, this.doc.wb.extent(sheet).cols + 6)); }

  raw(r: number, c: number, sheet = this.sheet): Raw | null {
    return this.doc.wb.get(sheet, r, c)?.raw ?? null;
  }

  // ---------- selection ----------
  select(r: number, c: number, extend = false) {
    r = Math.max(0, Math.min(this.rowCount() - 1, r));
    c = Math.max(0, Math.min(this.colCount() - 1, c));
    if (extend) this.sel = { ...this.sel, r1: Math.min(this.sel.ar, r), r2: Math.max(this.sel.ar, r), c1: Math.min(this.sel.ac, c), c2: Math.max(this.sel.ac, c) };
    else this.sel = { r1: r, c1: c, r2: r, c2: c, ar: r, ac: c };
    this.focusEnd = { r, c };
    this.emit();
  }

  /** the moving end of a shift-selection */
  focusEnd = { r: 0, c: 0 };

  selectAll() {
    this.sel = { r1: 0, c1: 0, r2: this.rowCount() - 1, c2: this.colCount() - 1, ar: this.sel.ar, ac: this.sel.ac };
    this.emit();
  }
  selectColumn(c: number, extend = false) {
    const from = extend ? this.sel.ac : c;
    this.sel = { r1: 0, r2: this.rowCount() - 1, c1: Math.min(from, c), c2: Math.max(from, c), ar: 0, ac: from };
    this.emit();
  }
  selectRow(r: number, extend = false) {
    const from = extend ? this.sel.ar : r;
    this.sel = { c1: 0, c2: this.colCount() - 1, r1: Math.min(from, r), r2: Math.max(from, r), ar: from, ac: 0 };
    this.emit();
  }

  private filled(r: number, c: number) { const v = this.raw(r, c); return v !== null && v !== ''; }

  /** Ctrl+arrow: jump to the edge of the current block of data. */
  jumpTarget(r: number, c: number, dr: number, dc: number): [number, number] {
    const maxR = this.rowCount() - 1, maxC = this.colCount() - 1;
    const inside = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr <= maxR && cc <= maxC;
    let nr = r + dr, nc = c + dc;
    if (!inside(nr, nc)) return [r, c];
    if (this.filled(r, c) && this.filled(nr, nc)) {
      while (inside(nr + dr, nc + dc) && this.filled(nr + dr, nc + dc)) { nr += dr; nc += dc; }
      return [nr, nc];
    }
    while (inside(nr, nc) && !this.filled(nr, nc)) {
      if (!inside(nr + dr, nc + dc)) return [nr, nc];
      nr += dr; nc += dc;
    }
    return [nr, nc];
  }

  move(dr: number, dc: number, extend: boolean, jump: boolean) {
    const from = extend ? this.focusEnd : { r: this.sel.ar, c: this.sel.ac };
    let [r, c] = jump ? this.jumpTarget(from.r, from.c, dr, dc) : [from.r + dr, from.c + dc];
    r = Math.max(0, Math.min(this.rowCount() - 1, r));
    c = Math.max(0, Math.min(this.colCount() - 1, c));
    if (extend) {
      this.sel = { ...this.sel, r1: Math.min(this.sel.ar, r), r2: Math.max(this.sel.ar, r), c1: Math.min(this.sel.ac, c), c2: Math.max(this.sel.ac, c) };
      this.focusEnd = { r, c };
      this.emit();
    } else this.select(r, c);
  }

  /** Enter/Tab inside a multi-cell selection cycles through it, like the original. */
  advance(dr: number, dc: number) {
    const s = this.sel;
    if (s.r1 === s.r2 && s.c1 === s.c2) return this.move(dr, dc, false, false);
    let r = s.ar + dr, c = s.ac + dc;
    if (dc) { if (c > s.c2) { c = s.c1; r++; } if (c < s.c1) { c = s.c2; r--; } if (r > s.r2) r = s.r1; if (r < s.r1) r = s.r2; }
    if (dr) { if (r > s.r2) { r = s.r1; c++; } if (r < s.r1) { r = s.r2; c--; } if (c > s.c2) c = s.c1; if (c < s.c1) c = s.c2; }
    this.sel = { ...s, ar: r, ac: c };
    this.emit();
  }

  goTo(ref: string): boolean {
    // optional sheet prefix: Sheet2!A1 or 'CO2 by country'!B3:C9
    const sm = /^\s*(?:'((?:[^']|'')+)'|([^!'\s][^!]*?))!(.*)$/.exec(ref);
    let sheetId = this.sheet;
    if (sm) {
      const name = sm[1] !== undefined ? sm[1].replace(/''/g, "'") : sm[2];
      const sh = this.doc.wb.sheetByName(name);
      if (!sh) return false;
      sheetId = sh.id;
      ref = sm[3];
    }
    const m = /^\s*([A-Za-z]{1,3}[0-9]{1,7})(?::([A-Za-z]{1,3}[0-9]{1,7}))?\s*$/.exec(ref);
    if (!m) return false;
    const a = parseCellName(m[1]);
    const b = m[2] ? parseCellName(m[2]) : a;
    if (!a || !b) return false;
    if (sheetId !== this.sheet) { this.editing = null; this.sheet = sheetId; }
    this.sel = { r1: Math.min(a.row, b.row), r2: Math.max(a.row, b.row), c1: Math.min(a.col, b.col), c2: Math.max(a.col, b.col), ar: a.row, ac: a.col };
    this.focusEnd = { r: b.row, c: b.col };
    this.emit();
    return true;
  }

  // ---------- editing ----------
  startEdit(source: 'cell' | 'bar', text?: string) {
    const { ar, ac } = this.sel;
    this.editing = { sheet: this.sheet, r: ar, c: ac, text: text ?? rawToText(this.raw(ar, ac)), source, fresh: text !== undefined };
    this.pointRef = null;
    this.caret = this.editing.text.length;
    this.pendingCaret = this.caret;
    this.emit();
  }
  /** caret position in the active formula input (kept without re-rendering) */
  caret = 0;

  /** Point mode: while a formula is typed, clicking a cell inserts its reference. Returns true when it did. */
  pointAt(ra: number, ca: number, rb = ra, cb = ca): boolean {
    const e = this.editing;
    if (!e) return false;
    const text = e.text, caret = Math.min(this.caret, text.length);
    let start: number, end: number;
    if (this.pointRef && caret === this.pointRef.end) ({ start, end } = this.pointRef);
    else if (canPoint(text, caret)) start = end = caret;
    else return false;
    let ref = rangeLabel({ r1: Math.min(ra, rb), c1: Math.min(ca, cb), r2: Math.max(ra, rb), c2: Math.max(ca, cb) });
    if (this.sheet !== e.sheet) ref = quoteSheetName(this.doc.wb.sheet(this.sheet)!.name) + '!' + ref;
    this.editing = { ...e, text: text.slice(0, start) + ref + text.slice(end) };
    this.pointRef = { start, end: start + ref.length, r: ra, c: ca };
    this.pendingCaret = this.caret = start + ref.length;
    this.emit();
    return true;
  }

  updateEdit(text: string) {
    if (!this.editing) return;
    this.pointRef = null;
    this.editing = { ...this.editing, text };
    this.emit();
  }
  cancelEdit() {
    this.editing = null;
    this.emit();
  }
  commitEdit(dr = 0, dc = 0) {
    const e = this.editing;
    if (!e) return;
    this.editing = null;
    let text = e.text;
    // close unbalanced parentheses like the original does
    if (text.startsWith('=')) {
      let depth = 0, inStr = false;
      for (const ch of text) { if (ch === '"') inStr = !inStr; else if (!inStr && ch === '(') depth++; else if (!inStr && ch === ')') depth--; }
      if (depth > 0 && !inStr) text += ')'.repeat(depth);
    }
    const before = this.raw(e.r, e.c, e.sheet);
    let after: Raw | null = text === '' ? null : text;
    const extra: Patch[] = [];
    // "$5", "1,200" and "10%" become numbers with a matching format, unless the cell already has one
    const typed = text.startsWith('=') || text.startsWith("'") ? null : parseTyped(text);
    if (typed) {
      const k = localKey(e.r, e.c);
      const st = this.doc.sheetUi(e.sheet).styles.get(k);
      after = typed.fmt === 'percent' ? text.trim() : String(typed.n);
      if (!st?.fmt || st.fmt === 'auto') extra.push({ k: 'styles', sheet: e.sheet, items: [[k, st, { ...st, fmt: typed.fmt, dec: typed.dec }]] });
    }
    if (rawToText(before) !== rawToText(after) || extra.length) this.applyCells(e.sheet, [[e.r, e.c, after]], 'Edit ' + cellLabel(e.r, e.c), extra);
    if (this.sheet !== e.sheet) this.sheet = e.sheet;
    if (dr || dc) this.advance(dr, dc); else this.emit();
  }

  // ---------- commands with history ----------
  private entry(label: string, patches: Patch[], selAfter = this.sel, sheetAfter = this.sheet, selBefore = this.sel, sheetBefore = this.sheet): Entry {
    return { label, patches, selBefore, selAfter, sheetBefore, sheetAfter };
  }

  /** Writes cells, records undo, recalculates. items: [row, col, raw|null] */
  applyCells(sheet: number, items: [number, number, Raw | null][], label: string, extra: Patch[] = []) {
    const patch: Patch = { k: 'cells', sheet, items: items.map(([r, c, raw]) => [r, c, this.raw(r, c, sheet), raw]) };
    patch.items = patch.items.filter(([, , b, a]) => b !== a);
    if (!patch.items.length && !extra.length) return;
    this.history.push(this.entry(label, [patch, ...extra]));
    this.applyPatch(patch, false);
    for (const p of extra) this.applyPatch(p, false);
    this.changed();
  }

  private applyPatch(p: Patch, undo: boolean) {
    const wb = this.doc.wb;
    switch (p.k) {
      case 'cells': {
        for (const [row, col, b, a] of p.items) this.journal.push([p.sheet, row, col, undo ? b : a]);
        const stats = wb.set(p.items.map(([row, col, b, a]) => ({ sheet: p.sheet, row, col, raw: undo ? b : a })));
        this.recalc = stats;
        this.recalcKind = 'edit';
        break;
      }
      case 'styles': {
        const u = this.doc.sheetUi(p.sheet);
        for (const [k, b, a] of p.items) { const v = undo ? b : a; if (v && Object.keys(v).length) u.styles.set(k, v); else u.styles.delete(k); }
        break;
      }
      case 'width': {
        const u = this.doc.sheetUi(p.sheet);
        const v = undo ? p.before : p.after;
        if (v === undefined) u.widths.delete(p.col); else u.widths.set(p.col, v);
        break;
      }
      case 'sheetAdd':
        if (undo) wb.deleteSheet(p.id);
        else wb.restoreSheet({ id: p.id, name: p.name, index: p.index, cells: [] });
        this.recalc = wb.lastStats;
        break;
      case 'sheetDelete':
        if (undo) {
          wb.restoreSheet({ ...p.data, index: p.index });
          this.doc.ui.set(p.data.id, { styles: new Map(p.data.styles), widths: new Map(p.data.widths) });
        } else wb.deleteSheet(p.data.id);
        this.recalc = wb.lastStats;
        break;
      case 'sheetRename':
        wb.renameSheet(p.id, undo ? p.before : p.after);
        this.recalc = wb.lastStats;
        break;
      case 'title':
        this.doc.title = undo ? p.before : p.after;
        break;
    }
  }

  undo() {
    if (this.editing) this.cancelEdit();
    const e = this.history.undoStack.pop();
    if (!e) return;
    for (const p of [...e.patches].reverse()) this.applyPatch(p, true);
    this.history.redoStack.push(e);
    this.sheet = this.doc.wb.sheet(e.sheetBefore) ? e.sheetBefore : this.doc.wb.sheets[0].id;
    this.sel = e.selBefore;
    this.focusEnd = { r: e.selBefore.ar, c: e.selBefore.ac };
    this.notify('Undid: ' + e.label);
    this.changed();
  }

  redo() {
    if (this.editing) this.cancelEdit();
    const e = this.history.redoStack.pop();
    if (!e) return;
    for (const p of e.patches) this.applyPatch(p, false);
    this.history.undoStack.push(e);
    this.sheet = this.doc.wb.sheet(e.sheetAfter) ? e.sheetAfter : this.doc.wb.sheets[0].id;
    this.sel = e.selAfter;
    this.notify('Redid: ' + e.label);
    this.changed();
  }

  clearSelection() {
    const s = this.sel;
    const items: [number, number, Raw | null][] = [];
    for (const [k] of this.cellsIn(s)) items.push([keyRow(k), keyCol(k), null]);
    this.applyCells(this.sheet, items, 'Clear ' + rangeLabel(s));
  }

  /** existing cells inside a range (sparse; never walks a whole 65k-row column) */
  private cellsIn(s: Sel): [number, Raw][] {
    const out: [number, Raw][] = [];
    const sh = this.doc.wb.sheet(this.sheet);
    if (!sh) return out;
    const area = (s.r2 - s.r1 + 1) * (s.c2 - s.c1 + 1);
    if (area > sh.cells.size) {
      for (const [k, c] of sh.cells) { const r = keyRow(k), col = keyCol(k); if (r >= s.r1 && r <= s.r2 && col >= s.c1 && col <= s.c2) out.push([k, c.raw]); }
    } else {
      for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) { const cell = sh.cells.get(localKey(r, c)); if (cell) out.push([localKey(r, c), cell.raw]); }
    }
    return out;
  }

  setStyle(change: Partial<Style> | ((st: Style | undefined) => Partial<Style>), label: string) {
    const s = this.sel;
    const area = (s.r2 - s.r1 + 1) * (s.c2 - s.c1 + 1);
    if (area > 200000) { this.notify('Select a smaller range to format (at most 200,000 cells).'); return; }
    const u = this.doc.sheetUi(this.sheet);
    const items: [number, Style | undefined, Style | undefined][] = [];
    for (let r = s.r1; r <= s.r2; r++)
      for (let c = s.c1; c <= s.c2; c++) {
        const k = localKey(r, c);
        const before = u.styles.get(k);
        const ch = typeof change === 'function' ? change(before) : change;
        const after: Style = { ...before, ...ch };
        for (const key of Object.keys(after) as (keyof Style)[]) if (after[key] === undefined) delete after[key];
        items.push([k, before, Object.keys(after).length ? after : undefined]);
      }
    const patch: Patch = { k: 'styles', sheet: this.sheet, items };
    this.history.push(this.entry(label, [patch]));
    this.applyPatch(patch, false);
    this.changed();
  }

  style(r: number, c: number, sheet = this.sheet): Style | undefined {
    return this.doc.ui.get(sheet)?.styles.get(localKey(r, c));
  }

  toggle(key: 'b' | 'i' | 's', label: string) {
    const cur = this.style(this.sel.ar, this.sel.ac)?.[key];
    this.setStyle({ [key]: cur ? undefined : true }, label);
  }

  bumpDecimals(delta: number) {
    this.setStyle((st) => {
      const v = this.doc.wb.value(this.sheet, this.sel.ar, this.sel.ac);
      let base = st?.dec;
      if (base === undefined) {
        const t = typeof v === 'number' ? String(v) : '';
        base = st?.fmt === 'percent' ? 1 : st?.fmt === 'number' || st?.fmt === 'currency' ? 2 : t.includes('.') ? t.split('.')[1].length : 0;
      }
      return { dec: Math.max(0, Math.min(10, base + delta)) };
    }, delta > 0 ? 'More decimals' : 'Fewer decimals');
  }

  resizeColumn(col: number, width: number) {
    const u = this.doc.sheetUi(this.sheet);
    const before = u.widths.get(col);
    const after = Math.max(24, Math.min(1000, Math.round(width)));
    if (before === after) return;
    const patch: Patch = { k: 'width', sheet: this.sheet, col, before, after };
    this.history.push(this.entry('Resize column', [patch]));
    this.applyPatch(patch, false);
    this.changed();
  }

  // ---------- clipboard ----------
  copyText(cut: boolean): string {
    const s = this.sel;
    const raws: (Raw | null)[][] = [], styles: (Style | undefined)[][] = [], lines: string[] = [];
    if ((s.r2 - s.r1 + 1) * (s.c2 - s.c1 + 1) > 500000) { this.notify('That range is too large to copy (at most 500,000 cells).'); return ''; }
    const ext = this.doc.wb.extent(this.sheet);
    const r2 = Math.min(s.r2, Math.max(s.r1, ext.rows)), c2 = Math.min(s.c2, Math.max(s.c1, ext.cols));
    for (let r = s.r1; r <= r2; r++) {
      const rr: (Raw | null)[] = [], ss: (Style | undefined)[] = [], tt: string[] = [];
      for (let c = s.c1; c <= c2; c++) {
        rr.push(this.raw(r, c));
        ss.push(this.style(r, c));
        const v = this.doc.wb.value(this.sheet, r, c);
        tt.push(tsvCell(v === null ? '' : typeof v === 'object' ? String(v) : String(v)));
      }
      raws.push(rr); styles.push(ss); lines.push(tt.join('\t'));
    }
    const text = lines.join('\n');
    this.clip = { sheet: this.sheet, r1: s.r1, c1: s.c1, r2, c2, cut, raws, styles, text };
    this.notify(cut ? 'Cut ' + rangeLabel({ ...s, r2, c2 }) + '. Paste to move it.' : 'Copied ' + rangeLabel({ ...s, r2, c2 }) + '.');
    return text;
  }

  paste(text: string) {
    const s = this.sel;
    const items: [number, number, Raw | null][] = [];
    const extra: Patch[] = [];
    const clip = this.clip && this.clip.text === text ? this.clip : null;
    if (clip) {
      const h = clip.raws.length, w = clip.raws[0]?.length || 0;
      // paste fills the selection when it is a multiple of the copied block
      const reps = (n: number, size: number) => (n % size === 0 ? n / size : 1);
      const ry = reps(s.r2 - s.r1 + 1, h), rx = reps(s.c2 - s.c1 + 1, w);
      const styleItems: [number, Style | undefined, Style | undefined][] = [];
      const u = this.doc.sheetUi(this.sheet);
      if (clip.cut) for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) items.push([clip.r1 + r, clip.c1 + c, null]);
      for (let y = 0; y < ry; y++) for (let x = 0; x < rx; x++)
        for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
          const tr = s.r1 + y * h + r, tc = s.c1 + x * w + c;
          if (tr >= MAX_ROWS || tc >= MAX_COLS) continue;
          const raw = clip.raws[r][c];
          const out = raw === null ? null : clip.cut ? raw : shiftFormula(raw, tr - (clip.r1 + r), tc - (clip.c1 + c));
          const i = items.findIndex(([a, b]) => a === tr && b === tc);
          if (i >= 0) items.splice(i, 1);
          items.push([tr, tc, out]);
          const k = localKey(tr, tc);
          styleItems.push([k, u.styles.get(k), clip.styles[r][c]]);
        }
      extra.push({ k: 'styles', sheet: this.sheet, items: styleItems });
      if (clip.cut) this.clip = null;
      this.applyCells(this.sheet, items, clip.cut ? 'Move' : 'Paste', extra);
      this.sel = { ...s, r2: Math.min(MAX_ROWS - 1, s.r1 + h * ry - 1), c2: Math.min(MAX_COLS - 1, s.c1 + w * rx - 1) };
    } else {
      // checked before any work, so a huge clipboard can not freeze the tab
      if (text.length > 4_000_000) { this.notify('That paste is too large (at most 50,000 cells).'); return; }
      const rows = parseTsv(text);
      if (!rows.length) return;
      let cells = 0; for (const r of rows) cells += r.length;
      if (cells > 50000) { this.notify('That paste is too large (at most 50,000 cells).'); return; }
      rows.forEach((row, r) => row.forEach((cell, c) => { if (s.r1 + r < MAX_ROWS && s.c1 + c < MAX_COLS) items.push([s.r1 + r, s.c1 + c, cell === '' ? null : cell]); }));
      this.applyCells(this.sheet, items, 'Paste');
      this.sel = { ...s, r2: Math.min(MAX_ROWS - 1, s.r1 + rows.length - 1), c2: Math.min(MAX_COLS - 1, s.c1 + Math.max(...rows.map((r) => r.length)) - 1) };
    }
    this.emit();
  }

  // ---------- fill handle ----------
  setFillPreview(r: number, c: number) {
    const s = this.sel;
    // extend along the axis with the larger distance, like the original
    const dDown = r - s.r2, dUp = s.r1 - r, dRight = c - s.c2, dLeft = s.c1 - c;
    const vert = Math.max(dDown, dUp), horiz = Math.max(dRight, dLeft);
    if (vert <= 0 && horiz <= 0) this.fill = null;
    else if (vert >= horiz) this.fill = dDown > 0 ? { r1: s.r1, c1: s.c1, r2: r, c2: s.c2 } : { r1: r, c1: s.c1, r2: s.r2, c2: s.c2 };
    else this.fill = dRight > 0 ? { r1: s.r1, c1: s.c1, r2: s.r2, c2: c } : { r1: s.r1, c1: c, r2: s.r2, c2: s.c2 };
    this.emit();
  }

  applyFill() {
    const f = this.fill;
    this.fill = null;
    if (!f) return this.emit();
    const s = this.sel;
    const items: [number, number, Raw | null][] = [];
    const vertical = f.c1 === s.c1 && f.c2 === s.c2;
    const srcLen = vertical ? s.r2 - s.r1 + 1 : s.c2 - s.c1 + 1;
    const lanes = vertical ? s.c2 - s.c1 + 1 : s.r2 - s.r1 + 1;
    const styleItems: [number, Style | undefined, Style | undefined][] = [];
    const u = this.doc.sheetUi(this.sheet);
    for (let lane = 0; lane < lanes; lane++) {
      const src: (Raw | null)[] = [];
      for (let i = 0; i < srcLen; i++) src.push(vertical ? this.raw(s.r1 + i, s.c1 + lane) : this.raw(s.r1 + lane, s.c1 + i));
      const nums = src.map((v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : null));
      const series = !this.copyOnly && srcLen >= 2 && nums.every((n) => n !== null);
      const step = series ? (nums[srcLen - 1]! - nums[0]!) / (srcLen - 1) : 0;
      // "Item 1" continues as "Item 2", "Item 3" (same text, trailing whole number, even step)
      const tm = src.map((v) => (typeof v === 'string' && !v.startsWith('=') ? /^(.*?\D)(\d+)$/.exec(v) : null));
      const tSteps = tm.every((m) => m && m[1] === tm[0]![1]) ? (srcLen === 1 ? 1 : (Number(tm[srcLen - 1]![2]) - Number(tm[0]![2])) / (srcLen - 1)) : NaN;
      const textSeries = !this.copyOnly && !series && Number.isInteger(tSteps) && tSteps !== 0;
      const start = vertical ? f.r1 : f.c1, end = vertical ? f.r2 : f.c2;
      const srcStart = vertical ? s.r1 : s.c1, srcEnd = vertical ? s.r2 : s.c2;
      for (let p = start; p <= end; p++) {
        if (p >= srcStart && p <= srcEnd) continue;
        const off = p - srcStart;
        const idx = ((off % srcLen) + srcLen) % srcLen;
        const from = srcStart + idx;
        let raw: Raw | null = src[idx];
        if (series) raw = Number((nums[0]! + step * off).toPrecision(15));
        else if (textSeries) { const n = Number(tm[0]![2]) + tSteps * off; raw = n >= 0 ? tm[0]![1] + n : src[idx]; }
        else if (raw !== null) raw = vertical ? shiftFormula(raw, p - from, 0) : shiftFormula(raw, 0, p - from);
        const r = vertical ? p : s.r1 + lane, c = vertical ? s.c1 + lane : p;
        items.push([r, c, raw]);
        const k = localKey(r, c);
        const srcStyle = vertical ? this.style(from, c) : this.style(r, from);
        styleItems.push([k, u.styles.get(k), srcStyle]);
      }
    }
    this.applyCells(this.sheet, items, 'Fill', [{ k: 'styles', sheet: this.sheet, items: styleItems }]);
    this.sel = { ...s, r1: f.r1, c1: f.c1, r2: f.r2, c2: f.c2 };
    this.emit();
  }

  /** Ctrl+D: copy the top row of the selection down through it. */
  fillDown() {
    const s = this.sel;
    if (s.r1 === s.r2) {
      if (s.r1 === 0) return;
      this.sel = { ...s, r1: s.r1 - 1, ar: s.r1 - 1 };
      this.fill = { r1: s.r1 - 1, c1: s.c1, r2: s.r2, c2: s.c2 };
      this.sel = { ...this.sel, r2: s.r1 - 1 };
    } else {
      this.fill = { r1: s.r1, c1: s.c1, r2: s.r2, c2: s.c2 };
      this.sel = { ...s, r2: s.r1 };
    }
    this.applyFillCopy();
  }

  /** like applyFill but always copies (no number series) */
  private applyFillCopy() {
    this.copyOnly = true;
    try { this.applyFill(); } finally { this.copyOnly = false; }
  }
  private copyOnly = false;

  // ---------- sheets ----------
  switchSheet(id: number) {
    if (this.editing && !this.editing.text.startsWith('=')) this.commitEdit();
    this.sheet = id;
    this.sel = { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 };
    this.focusEnd = { r: 0, c: 0 };
    this.emit();
  }

  addSheet() {
    const before = this.sheet;
    const s = this.doc.wb.addSheet();
    const index = this.doc.wb.sheets.findIndex((x) => x.id === s.id);
    this.history.push(this.entry('Add sheet', [{ k: 'sheetAdd', id: s.id, name: s.name, index }], { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 }, s.id, this.sel, before));
    this.sheet = s.id;
    this.sel = { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 };
    this.changed();
  }

  renameSheet(id: number, name: string): string | null {
    const s = this.doc.wb.sheet(id);
    if (!s) return 'Sheet not found.';
    if (name.trim() === s.name) return null;
    const before = s.name;
    const err = this.doc.wb.renameSheet(id, name);
    if (err) return err;
    this.history.push(this.entry('Rename sheet', [{ k: 'sheetRename', id, before, after: s.name }]));
    this.recalc = this.doc.wb.lastStats;
    this.changed();
    return null;
  }

  deleteSheet(id: number) {
    const wb = this.doc.wb;
    if (wb.sheets.length < 2) { this.notify('A spreadsheet needs at least one sheet.'); return; }
    const s = wb.sheet(id)!;
    const index = wb.sheets.findIndex((x) => x.id === id);
    const u = this.doc.sheetUi(id);
    const data = { id, name: s.name, cells: [...s.cells].map(([k, c]) => [k, c.raw] as [number, Raw]), styles: [...u.styles], widths: [...u.widths] };
    // formulas elsewhere that point at this sheet turn into #REF!; record them so undo restores the text
    const beforeRaw = new Map<string, Raw>();
    for (const o of wb.sheets) if (o.id !== id) for (const [k, c] of o.cells) if (isFormula(c.raw)) beforeRaw.set(o.id + ':' + k, c.raw);
    wb.deleteSheet(id);
    const fix: Patch[] = [];
    const bySheet = new Map<number, [number, number, Raw | null, Raw | null][]>();
    for (const o of wb.sheets) for (const [k, c] of o.cells) {
      const b = beforeRaw.get(o.id + ':' + k);
      if (b !== undefined && b !== c.raw) {
        if (!bySheet.has(o.id)) bySheet.set(o.id, []);
        bySheet.get(o.id)!.push([keyRow(k), keyCol(k), b, c.raw]);
      }
    }
    for (const [sid, items] of bySheet) fix.push({ k: 'cells', sheet: sid, items });
    const nextSheet = wb.sheets[Math.max(0, index - 1)].id;
    // undo order: restore the sheet first, then put the formula text back
    this.history.push(this.entry('Delete sheet "' + s.name + '"', [{ k: 'sheetDelete', data, index }, ...fix], { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 }, nextSheet));
    this.doc.ui.delete(id);
    this.sheet = nextSheet;
    this.sel = { r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0 };
    this.recalc = wb.lastStats;
    this.notify('Deleted "' + s.name + '". Press Ctrl+Z to bring it back.');
    this.changed();
  }

  setTitle(t: string) {
    const after = t.trim() || 'Untitled spreadsheet';
    if (after === this.doc.title) return;
    this.history.push(this.entry('Rename spreadsheet', [{ k: 'title', before: this.doc.title, after }]));
    this.doc.title = after;
    this.changed();
  }
}

export function cellLabel(r: number, c: number) {
  let s = '', n = c + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s + (r + 1);
}
export function rangeLabel(s: { r1: number; c1: number; r2: number; c2: number }) {
  return s.r1 === s.r2 && s.c1 === s.c2 ? cellLabel(s.r1, s.c1) : cellLabel(s.r1, s.c1) + ':' + cellLabel(s.r2, s.c2);
}

export const app = new App();
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __app: App }).__app = app;
