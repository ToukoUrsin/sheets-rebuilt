// Workbook model: sheets, cells, dependency graph and incremental recalculation.
import { localKey, keyRow, keyCol, cellId, idSheet, idRow, idCol, MAX_ROWS, MAX_COLS } from './address';
import { parseFormula, walkRefs, ParseError, Node } from './parser';
import { evalNode, EvalEnv } from './evaluate';
import { CellError, ERR, Scalar, isError, parseNumber } from './values';
import { print, Rewrite } from './refs';
import { clearAggCache } from './functions';

export type Raw = string | number | boolean;

export interface Cell {
  raw: Raw;
  value: Scalar;
  ast?: Node; // formulas only
}

export interface SheetData {
  id: number;
  name: string;
  cells: Map<number, Cell>; // key = localKey(row, col)
}

type RangeDep = { sheet: number; r1: number; r2: number; c1: number; c2: number; owner: number };
type Precedents = { cells: number[]; ranges: RangeDep[] };

export interface Change { sheet: number; row: number; col: number; raw: Raw | null }
export interface RecalcStats { recomputed: number; ms: number; cycles: number }

/** Literal user input -> stored value ("12" -> 12, "TRUE" -> true, "'12" -> "12"). */
export function literal(raw: Raw): Scalar {
  if (typeof raw !== 'string') return raw;
  if (raw.startsWith("'")) return raw.slice(1);
  const n = parseNumber(raw);
  if (n !== null) return n;
  const u = raw.trim().toUpperCase();
  if (u === 'TRUE') return true;
  if (u === 'FALSE') return false;
  return raw;
}

export const isFormula = (raw: Raw | null | undefined): raw is string => typeof raw === 'string' && raw.length > 0 && raw[0] === '=';

export class Workbook {
  sheets: SheetData[] = [];
  private nextSheetId = 1;
  private prec = new Map<number, Precedents>();
  private deps = new Map<number, Set<number>>();
  private rangeIdx = new Map<number, Map<number, Set<RangeDep>>>(); // sheet -> col -> deps
  /** set by the last recalculation */
  lastStats: RecalcStats = { recomputed: 0, ms: 0, cycles: 0 };

  // ---------- sheets ----------
  addSheet(name?: string): SheetData {
    const id = this.nextSheetId++;
    let n = name || 'Sheet' + id;
    let i = 2;
    while (this.sheetByName(n)) n = (name || 'Sheet') + ' ' + i++;
    const s: SheetData = { id, name: n, cells: new Map() };
    this.sheets.push(s);
    this.recompileAll(); // formulas that referenced a missing sheet with this name now resolve
    return s;
  }

  sheet(id: number): SheetData | undefined {
    return this.sheets.find((s) => s.id === id);
  }

  sheetByName(name: string): SheetData | undefined {
    const l = name.toLowerCase();
    return this.sheets.find((s) => s.name.toLowerCase() === l);
  }

  /** Renames a sheet and rewrites formulas that point at it. Returns an error message or null. */
  renameSheet(id: number, name: string): string | null {
    const s = this.sheet(id);
    if (!s) return 'Sheet not found.';
    const clean = name.trim();
    if (!clean) return 'A sheet name can not be empty.';
    if (clean.length > 100) return 'A sheet name can have at most 100 characters.';
    if (/[\[\]*?/\\:]/.test(clean)) return 'A sheet name can not contain [ ] * ? / \\ :';
    const other = this.sheetByName(clean);
    if (other && other.id !== id) return 'A sheet named "' + clean + '" already exists.';
    const from = s.name;
    this.rewriteFormulas({ rename: { from, to: clean } });
    s.name = clean;
    this.recompileAll();
    return null;
  }

  deleteSheet(id: number): void {
    const s = this.sheet(id);
    if (!s || this.sheets.length < 2) return;
    this.rewriteFormulas({ deleted: s.name });
    for (const key of s.cells.keys()) this.unlink(cellId(id, keyRow(key), keyCol(key)));
    this.sheets = this.sheets.filter((x) => x.id !== id);
    this.recompileAll();
  }

  /** Restores a deleted sheet exactly (used by undo). */
  restoreSheet(data: { id: number; name: string; index: number; cells: [number, Raw][] }): void {
    const s: SheetData = { id: data.id, name: data.name, cells: new Map() };
    for (const [k, raw] of data.cells) s.cells.set(k, { raw, value: null });
    this.sheets.splice(Math.min(data.index, this.sheets.length), 0, s);
    this.nextSheetId = Math.max(this.nextSheetId, data.id + 1);
    this.recompileAll();
  }

  /** Adds a sheet with cells without recalculating (loading a saved document). Call recompile() after. */
  restoreSheetQuiet(id: number, name: string, cells: [number, Raw][]): void {
    const s: SheetData = { id, name, cells: new Map() };
    for (const [k, raw] of cells) s.cells.set(k, { raw, value: null });
    this.sheets.push(s);
    this.nextSheetId = Math.max(this.nextSheetId, id + 1);
  }

  recompile(): RecalcStats {
    this.recompileAll();
    return this.lastStats;
  }

  private rewriteFormulas(w: Rewrite) {
    for (const s of this.sheets)
      for (const c of s.cells.values())
        if (c.ast) {
          const next = '=' + print(c.ast, w);
          if (next !== c.raw) c.raw = next;
        }
  }

  // ---------- reading ----------
  get(sheet: number, row: number, col: number): Cell | undefined {
    return this.sheet(sheet)?.cells.get(localKey(row, col));
  }

  value(sheet: number, row: number, col: number): Scalar {
    return this.sheetCache(sheet)?.get(localKey(row, col))?.value ?? null;
  }

  private cacheId = -1;
  private cacheSheet: Map<number, Cell> | undefined;
  private sheetCache(id: number) {
    if (id !== this.cacheId) {
      this.cacheId = id;
      this.cacheSheet = this.sheet(id)?.cells;
    }
    return this.cacheSheet;
  }

  /** Data extent of a sheet (last used row/col, -1 when empty). */
  extent(sheet: number): { rows: number; cols: number } {
    const hit = this.extCache.get(sheet);
    if (hit) return hit;
    let rows = -1, cols = -1;
    const s = this.sheet(sheet);
    if (s) for (const k of s.cells.keys()) { rows = Math.max(rows, keyRow(k)); cols = Math.max(cols, keyCol(k)); }
    const out = { rows, cols };
    this.extCache.set(sheet, out);
    return out;
  }
  private extCache = new Map<number, { rows: number; cols: number }>();

  // ---------- graph ----------
  private env(sheet: number): EvalEnv {
    return {
      sheet,
      sheetId: (name) => this.sheetByName(name)?.id ?? null,
      read: (s, r, c) => this.value(s, r, c),
    };
  }

  private link(id: number, ast: Node) {
    const sheet = idSheet(id);
    const p: Precedents = { cells: [], ranges: [] };
    walkRefs(ast, (r) => {
      const s = r.sheet === undefined ? sheet : this.sheetByName(r.sheet)?.id;
      if (s === undefined) return;
      if (r.t === 'ref') {
        const pid = cellId(s, r.row, r.col);
        p.cells.push(pid);
        let set = this.deps.get(pid);
        if (!set) this.deps.set(pid, (set = new Set()));
        set.add(id);
      } else {
        const d: RangeDep = {
          sheet: s,
          r1: Math.min(r.a.row, r.b.row), r2: Math.max(r.a.row, r.b.row),
          c1: Math.min(r.a.col, r.b.col), c2: Math.max(r.a.col, r.b.col),
          owner: id,
        };
        p.ranges.push(d);
        let cols = this.rangeIdx.get(s);
        if (!cols) this.rangeIdx.set(s, (cols = new Map()));
        for (let c = d.c1; c <= d.c2; c++) {
          let set = cols.get(c);
          if (!set) cols.set(c, (set = new Set()));
          set.add(d);
        }
      }
    });
    this.prec.set(id, p);
  }

  private unlink(id: number) {
    const p = this.prec.get(id);
    if (!p) return;
    for (const pid of p.cells) this.deps.get(pid)?.delete(id);
    for (const d of p.ranges) {
      const cols = this.rangeIdx.get(d.sheet);
      if (cols) for (let c = d.c1; c <= d.c2; c++) cols.get(c)?.delete(d);
    }
    this.prec.delete(id);
  }

  /** Formula cells that read this cell directly. */
  private dependentsOf(id: number, out: (dep: number) => void) {
    const set = this.deps.get(id);
    if (set) for (const d of set) out(d);
    const ranges = this.rangeIdx.get(idSheet(id))?.get(idCol(id));
    if (ranges) {
      const row = idRow(id);
      for (const d of ranges) if (row >= d.r1 && row <= d.r2) out(d.owner);
    }
  }

  /** Precedents of a formula cell (for highlighting and the dossier's graph view). */
  precedentsOf(sheet: number, row: number, col: number): Precedents | undefined {
    return this.prec.get(cellId(sheet, row, col));
  }

  private compile(id: number, cell: Cell) {
    this.unlink(id);
    cell.ast = undefined;
    if (!isFormula(cell.raw)) {
      cell.value = literal(cell.raw);
      return;
    }
    try {
      cell.ast = parseFormula(cell.raw.slice(1));
      this.link(id, cell.ast);
    } catch (e) {
      cell.value = e instanceof ParseError ? ERR.parse(e.message) : ERR.parse('Formula parse error.');
    }
  }

  private recompileAll() {
    this.prec.clear();
    this.deps.clear();
    this.rangeIdx.clear();
    this.cacheId = -1;
    this.extCache.clear();
    for (const s of this.sheets) for (const [k, c] of s.cells) this.compile(cellId(s.id, keyRow(k), keyCol(k)), c);
    this.recalcAll();
  }

  // ---------- writing ----------
  /** Applies user edits and recalculates only what depends on them. */
  set(changes: Change[]): RecalcStats {
    const seeds: number[] = [];
    for (const ch of changes) {
      const s = this.sheet(ch.sheet);
      if (!s || ch.row < 0 || ch.col < 0 || ch.row >= MAX_ROWS || ch.col >= MAX_COLS) continue;
      const k = localKey(ch.row, ch.col);
      const id = cellId(ch.sheet, ch.row, ch.col);
      if (ch.raw === null || ch.raw === '') {
        this.unlink(id);
        s.cells.delete(k);
      } else {
        let c = s.cells.get(k);
        if (!c) s.cells.set(k, (c = { raw: ch.raw, value: null }));
        c.raw = ch.raw;
        this.compile(id, c);
      }
      seeds.push(id);
    }
    this.cacheId = -1;
    this.extCache.clear();
    return this.recalc(seeds, true);
  }

  /** Loads cells without recalculating per cell; call recalcAll() after. */
  load(sheet: number, cells: Iterable<[number, number, Raw]>) {
    const s = this.sheet(sheet);
    if (!s) return;
    for (const [r, c, raw] of cells) {
      const cell: Cell = { raw, value: null };
      s.cells.set(localKey(r, c), cell);
      this.compile(cellId(sheet, r, c), cell);
    }
    this.cacheId = -1;
    this.extCache.clear();
  }

  recalcAll(): RecalcStats {
    const all: number[] = [];
    for (const id of this.prec.keys()) all.push(id);
    return this.recalc(all, false);
  }

  /**
   * Recalculates the seeds' dependents in dependency order (Kahn), then marks cycles (Tarjan)
   * with a circular-reference error and finishes the cells that only depend on them.
   */
  recalc(seeds: number[], expand: boolean): RecalcStats {
    const t0 = performance.now();
    const dirty = new Set<number>();
    const stack = [...seeds];
    if (expand) {
      while (stack.length) {
        const id = stack.pop()!;
        if (dirty.has(id)) continue;
        dirty.add(id);
        this.dependentsOf(id, (d) => { if (!dirty.has(d)) stack.push(d); });
      }
    } else for (const id of seeds) dirty.add(id);

    // in-degree inside the dirty set
    const indeg = new Map<number, number>();
    for (const id of dirty) indeg.set(id, 0);
    const edges = new Map<number, number[]>();
    for (const id of dirty) {
      const outs: number[] = [];
      this.dependentsOf(id, (d) => { if (dirty.has(d) && d !== id) { outs.push(d); indeg.set(d, indeg.get(d)! + 1); } });
      edges.set(id, outs);
    }
    // self references
    const selfRef = new Set<number>();
    for (const id of dirty) this.dependentsOf(id, (d) => { if (d === id) selfRef.add(id); });

    let recomputed = 0;
    const done = new Set<number>();
    const run = (queue: number[]) => {
      clearAggCache();
      while (queue.length) {
        const id = queue.pop()!;
        done.add(id);
        if (this.evaluate(id)) recomputed++;
        for (const d of edges.get(id)!) {
          const n = indeg.get(d)! - 1;
          indeg.set(d, n);
          if (n === 0 && !done.has(d) && !selfRef.has(d)) queue.push(d);
        }
      }
    };
    run([...dirty].filter((id) => indeg.get(id) === 0 && !selfRef.has(id)));

    let cycles = 0;
    if (done.size < dirty.size) {
      const rest = [...dirty].filter((id) => !done.has(id));
      const cyclic = this.cyclicNodes(rest, edges, selfRef);
      cycles = cyclic.size;
      for (const id of cyclic) {
        const c = this.cellById(id);
        if (c) c.value = ERR.circular();
        done.add(id);
        recomputed++;
      }
      // release dependents of cycle nodes
      const queue: number[] = [];
      for (const id of cyclic) for (const d of edges.get(id)!) {
        if (done.has(d)) continue;
        const n = indeg.get(d)! - 1;
        indeg.set(d, n);
        if (n === 0) queue.push(d);
      }
      run(queue);
      // anything left waits on a cycle through a path we could not order: mark it too
      for (const id of rest) if (!done.has(id)) { const c = this.cellById(id); if (c) c.value = ERR.circular(); }
    }
    this.lastStats = { recomputed, ms: performance.now() - t0, cycles };
    return this.lastStats;
  }

  private cyclicNodes(nodes: number[], edges: Map<number, number[]>, selfRef: Set<number>): Set<number> {
    const inSet = new Set(nodes);
    const index = new Map<number, number>(), low = new Map<number, number>();
    const onStack = new Set<number>();
    const st: number[] = [];
    const out = new Set<number>();
    let i = 0;
    // iterative Tarjan
    for (const start of nodes) {
      if (index.has(start)) continue;
      const work: [number, number][] = [[start, 0]];
      while (work.length) {
        const top = work[work.length - 1];
        const [v, ei] = top;
        if (ei === 0) {
          index.set(v, i); low.set(v, i); i++;
          st.push(v); onStack.add(v);
        }
        const outs = (edges.get(v) || []).filter((w) => inSet.has(w));
        if (ei < outs.length) {
          top[1]++;
          const w = outs[ei];
          if (!index.has(w)) work.push([w, 0]);
          else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
          continue;
        }
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low.set(parent, Math.min(low.get(parent)!, low.get(v)!));
        }
        if (low.get(v) === index.get(v)) {
          const comp: number[] = [];
          let w: number;
          do { w = st.pop()!; onStack.delete(w); comp.push(w); } while (w !== v);
          if (comp.length > 1 || selfRef.has(v)) comp.forEach((x) => out.add(x));
        }
      }
    }
    return out;
  }

  private cellById(id: number): Cell | undefined {
    return this.sheetCache(idSheet(id))?.get(localKey(idRow(id), idCol(id)));
  }

  /** Evaluates one formula cell; returns false for non-formula cells. */
  private evaluate(id: number): boolean {
    const c = this.cellById(id);
    if (!c || !c.ast) return false;
    let v: Scalar;
    try {
      v = evalNode(c.ast, this.env(idSheet(id)));
    } catch (e) {
      v = ERR.value(String((e as Error)?.message || e));
    }
    if (v === null) v = 0; // a formula pointing at an empty cell shows 0
    c.value = v;
    return true;
  }

  /** Baseline used by the benchmark: re-evaluate every formula cell in dependency order. */
  recalcEverything(): RecalcStats {
    return this.recalcAll();
  }
}

export function errorMessage(v: Scalar): string | null {
  return isError(v) ? (v as CellError).message : null;
}
