// The deck controller: selection, text editing, commands, undo/redo, saving and linked data.
// React reads it through useSyncExternalStore; every change bumps version.
import { Deck, El, Slide, uid, clone, validDeck, text, shape, para, W, H } from './model';
import { Flat, toFlat, fromFlat, splice, plainFlat, slice, markAt, toggleMark, prevChar, nextChar, prevWord, nextWord, plainText, toHtml } from './text';
import { getDeck, putDeck, listDecks, announce, onOtherTab, DeckRecord } from './db';
import { sheetsDoc, seedDoc, onSheetsSaved, readChart, readTable, sameChart, sameTable } from './linked';
import type { ChartSnap, TableSnap, Link } from './model';
import { dossierDeck } from './dossier';

export interface Edit { id: string; a: number; f: number; compose: string | null; pending: number | null; fresh?: boolean }
interface Entry { label: string; before: string; after: string; cur: number; curAfter: number; edit: Edit | null; editAfter: Edit | null; merge?: string; t: number }
export type Live = { ok: true; chart?: ChartSnap; table?: TableSnap; stale: boolean } | { ok: false; error: string };

export const ORIGINAL = 'dossier';

export class DeckStore {
  deck: Deck = dossierDeck();
  id = ORIGINAL;
  mode: 'loading' | 'ready' | 'missing' = 'loading';
  cur = 0;
  sel = new Set<string>();
  editing: Edit | null = null;
  undoStack: Entry[] = [];
  redoStack: Entry[] = [];
  save: 'idle' | 'saving' | 'saved' | 'error' = 'idle';
  saveError = '';
  otherTab = false;
  toast: { id: number; text: string } | null = null;
  present: number | null = null;
  explode = false;
  drawTool: 'rect' | 'ellipse' | 'text' | null = null; // armed by the toolbar: the next drag on the slide draws this shape
  live = new Map<string, Live>();
  linkError = '';
  dialog: 'shortcuts' | 'link' | 'open' | null = null;
  decks: DeckRecord[] = [];
  version = 0;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getVersion = () => this.version;
  emit() { this.version++; for (const l of this.listeners) l(); }

  get isOriginal() { return this.id === ORIGINAL; }
  get slide(): Slide { return this.deck.slides[this.cur]; }
  el(id: string | null | undefined): El | undefined { return id ? this.slide.els.find((e) => e.id === id) : undefined; }
  get selected(): El[] { return this.slide.els.filter((e) => this.sel.has(e.id)); }

  // ---------- loading ----------
  async init(path: string, hash: string) {
    const m = /^\/d\/([a-z0-9]{4,20})$/.exec(path);
    if (m) {
      try {
        const r = await getDeck(m[1]);
        if (r && validDeck(r.deck)) { this.deck = r.deck; this.id = r.id; }
        else { this.mode = 'missing'; this.emit(); return; }
      } catch (e) { this.saveError = (e as Error).message; this.save = 'error'; }
    }
    const n = parseInt(hash.replace(/^#(slide=)?/, ''), 10);
    if (n >= 1 && n <= this.deck.slides.length) this.cur = n - 1;
    this.mode = 'ready';
    this.emit();
    onOtherTab((id) => { if (id === this.id) this.otherTabSaved(); });
    onSheetsSaved(() => this.refreshLinks(true));
    this.refreshLinks(false);
  }

  private async otherTabSaved() {
    if (this.dirty || this.editing) { this.otherTab = true; this.emit(); return; }
    const r = await getDeck(this.id).catch(() => undefined);
    if (r && validDeck(r.deck)) { this.deck = r.deck; this.cur = Math.min(this.cur, this.deck.slides.length - 1); this.sel = new Set([...this.sel].filter((i) => this.el(i))); this.emit(); }
  }
  async reloadFromStorage() {
    const r = await getDeck(this.id).catch(() => undefined);
    if (r && validDeck(r.deck)) { this.deck = r.deck; this.editing = null; this.sel.clear(); this.cur = Math.min(this.cur, this.deck.slides.length - 1); this.undoStack = []; this.redoStack = []; }
    this.otherTab = false; this.dirty = false; this.emit();
  }
  keepMine() { this.otherTab = false; this.dirty = true; this.flush(); this.emit(); }

  // ---------- history ----------
  /** Runs fn on the deck and records one undo step (merged with the last when merge keys match). */
  change(label: string, fn: (d: Deck) => void, o: { merge?: string; editAfter?: Edit | null } = {}): boolean {
    const before = JSON.stringify(this.deck), cur = this.cur, edit = this.editing && { ...this.editing, compose: null };
    fn(this.deck);
    const after = JSON.stringify(this.deck);
    if (o.editAfter !== undefined) this.editing = o.editAfter;
    if (before === after) { this.emit(); return false; }
    const last = this.undoStack[this.undoStack.length - 1], now = Date.now();
    const editAfter = this.editing && { ...this.editing, compose: null };
    if (o.merge && last && last.merge === o.merge && now - last.t < 1500 && !this.redoStack.length) {
      last.after = after; last.t = now; last.editAfter = editAfter; last.curAfter = this.cur;
    } else {
      this.undoStack.push({ label, before, after, cur, curAfter: this.cur, edit, editAfter, merge: o.merge, t: now });
      if (this.undoStack.length > 300) this.undoStack.shift();
    }
    this.redoStack = [];
    this.changed();
    return true;
  }
  /** For drags: take a snapshot at mousedown, mutate freely, then record once at mouseup. */
  gestureStart() { return JSON.stringify(this.deck); }
  gestureEnd(label: string, before: string) {
    const after = JSON.stringify(this.deck);
    if (after === before) { this.emit(); return; }
    this.undoStack.push({ label, before, after, cur: this.cur, curAfter: this.cur, edit: null, editAfter: null, t: Date.now() });
    this.redoStack = [];
    this.changed();
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() {
    const e = this.undoStack.pop(); if (!e) return this.say('Nothing to undo');
    this.redoStack.push(e);
    this.restore(e.before, e.cur, e.edit);
    this.say('Undid: ' + e.label);
  }
  redo() {
    const e = this.redoStack.pop(); if (!e) return this.say('Nothing to redo');
    this.undoStack.push(e);
    this.restore(e.after, e.curAfter, e.editAfter);
    this.say('Redid: ' + e.label);
  }
  private restore(json: string, cur: number, edit: Edit | null) {
    this.deck = JSON.parse(json);
    this.cur = Math.max(0, Math.min(cur, this.deck.slides.length - 1));
    this.editing = edit && this.el(edit.id) ? { ...edit, compose: null } : null;
    this.sel = this.editing ? new Set([this.editing.id]) : new Set([...this.sel].filter((i) => this.el(i)));
    if (this.editing) { const L = toFlat(this.el(this.editing.id)!.paras).s.length; this.editing.a = Math.min(this.editing.a, L); this.editing.f = Math.min(this.editing.f, L); }
    // an undone Update makes the object stale again (and a redone one fresh): compare with the last values read
    for (const s of this.deck.slides) for (const e of s.els) {
      const v = this.live.get(e.id); if (!v || !v.ok) continue;
      v.stale = v.chart ? !sameChart(v.chart, e.chart) : v.table ? !sameTable(v.table, e.table) : false;
    }
    this.changed();
  }

  /** grows a text box to fit its text (part of the typing step, so no undo entry of its own) */
  fitHeight(id: string, h: number) {
    const e = this.el(id); if (!e || this.isOriginal) return;
    const nh = Math.min(h, H - e.y);
    if (nh <= e.h) return;
    e.h = nh; this.changed();
  }

  // ---------- saving ----------
  private changed() {
    this.dirty = true;
    if (this.isOriginal) this.fork(false);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
    this.emit();
  }
  private fork(explicit: boolean) {
    const from = this.id;
    this.id = uid();
    history.pushState(null, '', '/d/' + this.id + location.hash); // Back returns to the original
    this.say(explicit ? 'Copy made. The original is unchanged.' : 'You are now editing your own copy. The original dossier is unchanged.', 5000);
    void from;
  }
  makeCopy() {
    const d = clone(this.deck);
    this.deck = d; this.undoStack = []; this.redoStack = [];
    if (!this.isOriginal) this.deck.title = 'Copy of ' + this.deck.title;
    this.fork(true);
    this.dirty = true; this.flush(); this.emit();
  }
  newDeck() {
    this.stopEdit();
    this.deck = { v: 1, title: 'Untitled presentation', slides: [{ id: uid(), bg: '#ffffff', els: [text(80, 180, 800, 90, [para('', { b: true })], { size: 44, align: 'center', ph: 'Click to add title' }), text(80, 290, 800, 50, [para('')], { size: 22, color: '#59636e', align: 'center', ph: 'Click to add subtitle' })] }] };
    this.cur = 0; this.sel.clear(); this.undoStack = []; this.redoStack = [];
    this.id = uid(); history.pushState(null, '', '/d/' + this.id);
    this.dirty = true; this.flush(); this.refreshLinks(false); this.emit();
  }
  hasUnsaved() { return this.dirty; }
  async flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.dirty || this.isOriginal || this.otherTab) return;
    this.dirty = false; this.save = 'saving'; this.emit();
    const savedAt = Date.now();
    try {
      await putDeck({ id: this.id, deck: this.deck, savedAt, from: ORIGINAL });
      announce(this.id, savedAt);
      if (!this.dirty) this.save = 'saved';
    } catch (e) {
      this.dirty = true; this.save = 'error';
      this.saveError = 'Not saved: ' + ((e as Error).message || 'storage failed') + '. Your changes stay in this tab; export a PDF to keep them.';
    }
    this.emit();
  }
  async openList() { this.decks = await listDecks().catch(() => []); this.dialog = 'open'; this.emit(); }

  // ---------- messages ----------
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  say(text: string, ms = 2400) {
    this.toast = { id: (this.toast?.id ?? 0) + 1, text };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toast = null; this.emit(); }, ms);
    this.emit();
  }

  // ---------- navigation and selection ----------
  go(i: number) {
    if (i < 0 || i >= this.deck.slides.length) return;
    this.stopEdit();
    this.cur = i; this.sel.clear();
    history.replaceState(null, '', location.pathname + '#slide=' + (i + 1));
    this.emit();
  }
  select(ids: string[]) { this.sel = new Set(ids); this.emit(); }

  // ---------- element commands ----------
  add(e: El) { this.stopEdit(); this.change('Insert ' + (e.type === 'text' ? 'text box' : e.type), (d) => d.slides[this.cur].els.push(e)); this.sel = new Set([e.id]); this.emit(); }
  addText() { const e = text(330, 230, 300, 56, [[{ t: '' }]], { size: 20 }); this.add(e); this.startEdit(e.id, 0, true); }
  addShapeAt(t: 'rect' | 'ellipse' | 'text', x: number, y: number, w: number, h: number) {
    this.drawTool = null;
    if (t === 'text') { const e = text(Math.round(x), Math.round(y), Math.round(w), Math.round(h), [[{ t: '' }]], { size: 20 }); this.add(e); this.startEdit(e.id, 0, true); return; }
    this.add(shape(t, Math.round(x), Math.round(y), Math.round(w), Math.round(h), t === 'rect' ? '#1f6feb' : '#be185d')); }
  addShape(t: 'rect' | 'ellipse') { this.add(shape(t, t === 'rect' ? 380 : 410, 200, t === 'rect' ? 200 : 140, 140, t === 'rect' ? '#1f6feb' : '#be185d')); }
  remove() {
    if (!this.sel.size) return;
    const ids = new Set(this.sel);
    this.change(ids.size > 1 ? 'Delete ' + ids.size + ' objects' : 'Delete', (d) => { d.slides[this.cur].els = d.slides[this.cur].els.filter((e) => !ids.has(e.id)); });
    this.sel.clear(); this.emit();
  }
  duplicate() {
    if (!this.sel.size) return;
    const n = this.selected.map((e) => ({ ...clone(e), id: uid(), x: e.x + 12, y: e.y + 12 }));
    this.change('Duplicate', (d) => d.slides[this.cur].els.push(...n));
    this.sel = new Set(n.map((e) => e.id)); this.emit();
  }
  nudge(dx: number, dy: number) {
    if (!this.sel.size) return;
    const ids = new Set(this.sel);
    this.change('Move', (d) => d.slides[this.cur].els.forEach((e) => { if (ids.has(e.id)) { e.x += dx; e.y += dy; } }), { merge: 'nudge' });
  }
  order(dir: 1 | -1 | 'front' | 'back') {
    if (this.sel.size !== 1) return;
    const id = [...this.sel][0];
    this.change(dir === 'front' ? 'Bring to front' : dir === 'back' ? 'Send to back' : dir === 1 ? 'Bring forward' : 'Send backward', (d) => {
      const a = d.slides[this.cur].els, i = a.findIndex((e) => e.id === id), [e] = a.splice(i, 1);
      const j = dir === 'front' ? a.length : dir === 'back' ? 0 : Math.max(0, Math.min(a.length, i + dir));
      a.splice(j, 0, e);
    });
  }
  set(props: Partial<El>, label = 'Format') {
    const ids = new Set(this.editing ? [this.editing.id] : this.sel);
    if (!ids.size) return;
    this.change(label, (d) => d.slides[this.cur].els.forEach((e) => { if (ids.has(e.id)) Object.assign(e, props); }));
  }
  setBg(bg: string) { this.change('Background', (d) => { d.slides[this.cur].bg = bg; }); }
  setTitle(t: string) { const v = t.trim() || 'Untitled presentation'; this.change('Rename', (d) => { d.title = v; }); }

  // ---------- slide commands ----------
  addSlide() {
    this.stopEdit();
    const s: Slide = { id: uid(), bg: '#ffffff', els: [text(64, 40, 832, 64, [para('', { b: true })], { size: 34, ph: 'Click to add title' }), text(64, 120, 832, 360, [para('')], { size: 20, ph: 'Click to add text' })] };
    this.change('New slide', (d) => d.slides.splice(this.cur + 1, 0, s));
    this.go(this.cur + 1);
  }
  dupSlide() {
    this.stopEdit();
    const s = clone(this.slide); s.id = uid(); s.els.forEach((e) => (e.id = uid()));
    this.change('Duplicate slide', (d) => d.slides.splice(this.cur + 1, 0, s));
    this.go(this.cur + 1);
  }
  delSlide() {
    if (this.deck.slides.length < 2) return this.say('A presentation keeps at least one slide');
    this.stopEdit();
    const i = this.cur;
    this.change('Delete slide', (d) => d.slides.splice(i, 1));
    this.cur = Math.min(i, this.deck.slides.length - 1); this.sel.clear(); this.emit();
  }
  moveSlide(from: number, to: number) {
    if (from === to || to < 0 || to >= this.deck.slides.length) return;
    this.change('Move slide', (d) => { const [s] = d.slides.splice(from, 1); d.slides.splice(to, 0, s); });
    this.cur = to; this.emit();
  }

  // ---------- text editing ----------
  startEdit(id: string, pos?: number, fresh = false) {
    const e = this.el(id); if (!e) return;
    const L = toFlat(e.paras).s.length, p = pos === undefined ? L : Math.max(0, Math.min(L, pos));
    this.editing = { id, a: p, f: p, compose: null, pending: null, fresh };
    this.sel = new Set([id]);
    this.emit();
  }
  stopEdit() {
    const ed = this.editing; if (!ed) return;
    this.editing = null;
    const e = this.el(ed.id);
    if (e && e.type === 'text' && ed.fresh && !plainText(e.paras).trim()) {
      // an empty new text box goes away, as in the reference; the insert step is undone with it
      const last = this.undoStack[this.undoStack.length - 1];
      if (last && last.label === 'Insert text box') { this.undoStack.pop(); this.deck = JSON.parse(last.before); this.changed(); }
      this.sel.clear();
    }
    this.emit();
  }
  flat(): Flat { const e = this.editing && this.el(this.editing.id); return e ? toFlat(e.paras) : { s: '', m: [] }; }
  range(): [number, number] { const ed = this.editing!; return [Math.min(ed.a, ed.f), Math.max(ed.a, ed.f)]; }
  caret(a: number, f = a, keepPending = false) {
    if (!this.editing) return;
    this.editing = { ...this.editing, a, f, pending: keepPending ? this.editing.pending : null };
    this.emit();
  }
  /** Replaces the selection with ins and puts the caret after it. */
  private replace(ins: Flat, label: string, merge?: string) {
    const ed = this.editing; if (!ed) return;
    const f = this.flat(), [a, b] = this.range();
    if (ins.s.length + f.s.length - (b - a) > 100000) { this.say('A text box holds up to 100,000 characters'); return; }
    const nf = splice(f, a, b, ins), p = a + ins.s.length;
    const id = ed.id;
    this.change(label, (d) => { const e = d.slides[this.cur].els.find((x) => x.id === id); if (e) e.paras = fromFlat(nf); }, { merge, editAfter: { ...ed, a: p, f: p, compose: null, pending: null } });
  }
  type(t: string) {
    const ed = this.editing; if (!ed || !t) return;
    const f = this.flat(), [a] = this.range();
    const mark = ed.a === ed.f && ed.pending !== null ? ed.pending : markAt(f, a);
    this.replace(plainFlat(t, mark), 'Typing', (/\s/.test(t) && t.length === 1 ? 'type-space:' : 'type:') + ed.id);
  }
  insertFlat(ins: Flat, label = 'Paste') { this.replace(ins, label); }
  newParagraph() { const ed = this.editing; if (!ed) return; this.replace({ s: '\n', m: [0] }, 'New paragraph'); }
  deleteDir(dir: -1 | 1, word = false) {
    const ed = this.editing; if (!ed) return;
    const f = this.flat();
    let [a, b] = this.range();
    if (a === b) {
      if (dir < 0) a = word ? prevWord(f.s, a) : prevChar(f.s, a);
      else b = word ? nextWord(f.s, b) : nextChar(f.s, b);
      if (a === b) return;
    }
    const nf = splice(f, a, b, { s: '', m: [] }), id = ed.id;
    this.change('Delete text', (d) => { const e = d.slides[this.cur].els.find((x) => x.id === id); if (e) e.paras = fromFlat(nf); }, { merge: 'del:' + id, editAfter: { ...ed, a, f: a, compose: null, pending: null } });
  }
  toggle(bit: number, label: string) {
    const ed = this.editing;
    if (!ed) {
      // whole boxes selected: toggle over all their text
      const ids = new Set(this.sel); if (!ids.size) return;
      const els = this.selected.filter((e) => e.type !== 'chart' && e.type !== 'table');
      const allOn = els.every((e) => { const f = toFlat(e.paras); return f.s.replace(/\n/g, '').length > 0 && f.m.every((m, i) => f.s[i] === '\n' || (m & bit)); });
      this.change(label, (d) => d.slides[this.cur].els.forEach((e) => {
        if (!ids.has(e.id)) return;
        const f = toFlat(e.paras);
        e.paras = fromFlat({ s: f.s, m: f.m.map((m, i) => (f.s[i] === '\n' ? 0 : allOn ? m & ~bit : m | bit)) });
      }));
      return;
    }
    const f = this.flat(), [a, b] = this.range();
    if (a === b) { const base = ed.pending ?? markAt(f, a); this.editing = { ...ed, pending: base ^ bit }; this.emit(); return; }
    const nf = toggleMark(f, a, b, bit), id = ed.id;
    this.change(label, (d) => { const e = d.slides[this.cur].els.find((x) => x.id === id); if (e) e.paras = fromFlat(nf); });
  }
  selectedFlat(): Flat { const [a, b] = this.range(); return slice(this.flat(), a, b); }
  clipboard(): { plain: string; html: string } | null {
    if (!this.editing) return null;
    const s = this.selectedFlat(); if (!s.s) return null;
    return { plain: s.s, html: toHtml(s) };
  }
  setCompose(t: string | null) { if (this.editing) { this.editing = { ...this.editing, compose: t || null }; this.emit(); } }

  // ---------- linked charts and tables ----------
  async refreshLinks(reload: boolean) {
    let doc;
    try { doc = await sheetsDoc(reload); this.linkError = ''; }
    catch (e) { this.linkError = (e as Error).message; this.emit(); return; }
    const live = new Map<string, Live>();
    // a linked object that was never filled (the built-in dossier) takes the values of the sample workbook as shipped,
    // so if this browser's sheet was changed the deck says so instead of redrawing quietly
    const empty = this.deck.slides.some((s) => s.els.some((e) => e.link && (e.type === 'chart' ? !e.chart?.at : e.type === 'table' ? !e.table?.at : false)));
    const base = empty ? await seedDoc().catch(() => doc) : doc;
    for (const s of this.deck.slides) for (const e of s.els) {
      if (!e.link) continue;
      if (e.type === 'chart') { if (!e.chart || !e.chart.at) { const b = readChart(base, e.link); if (b.ok) e.chart = b.snap; } const g = readChart(doc, e.link); live.set(e.id, g.ok ? { ok: true, chart: g.snap, stale: !sameChart(g.snap, e.chart) } : g); }
      else if (e.type === 'table') { if (!e.table || !e.table.at) { const b = readTable(base, e.link); if (b.ok) e.table = b.snap; } const g = readTable(doc, e.link); live.set(e.id, g.ok ? { ok: true, table: g.snap, stale: !sameTable(g.snap, e.table) } : g); }
    }
    this.live = live;
    this.emit();
  }
  staleCount() { let n = 0; for (const v of this.live.values()) if (v.ok && v.stale) n++; return n; }
  updateLinked(ids?: string[]) {
    const take = ids ? new Set(ids) : null;
    let n = 0;
    this.change(ids && ids.length === 1 ? 'Update linked object' : 'Update linked objects', (d) => d.slides.forEach((s) => s.els.forEach((e) => {
      if (take && !take.has(e.id)) return;
      const v = this.live.get(e.id); if (!v || !v.ok || !v.stale) return;
      if (v.chart) e.chart = clone(v.chart); if (v.table) e.table = clone(v.table); n++;
    })));
    for (const [k, v] of this.live) if (v.ok && (!take || take.has(k))) v.stale = false;
    this.say(n ? 'Updated ' + n + ' linked ' + (n === 1 ? 'object' : 'objects') + ' from the spreadsheet' : 'Already up to date');
  }
  async insertLinked(kind: 'chart' | 'table', link: Link): Promise<string | null> {
    let doc;
    try { doc = await sheetsDoc(true); } catch (e) { return (e as Error).message; }
    const g = kind === 'chart' ? readChart(doc, link) : readTable(doc, link);
    if (!g.ok) return g.error;
    const e: El = kind === 'chart'
      ? { ...shape('rect', 160, 110, 640, 360, '#ffffff'), type: 'chart', color: '#1f2328', link, chart: g.snap as ChartSnap }
      : { ...shape('rect', 160, 110, 640, 300, '#ffffff'), type: 'table', color: '#1f2328', size: 14, link, table: g.snap as TableSnap };
    this.add(e);
    this.live.set(e.id, { ok: true, ...(kind === 'chart' ? { chart: g.snap as ChartSnap } : { table: g.snap as TableSnap }), stale: false });
    this.dialog = null; this.emit();
    return null;
  }
}

export const store = new DeckStore();
// read-only handle for the browser test suites (tests/e2e) and the curious
if (typeof window !== 'undefined') (window as unknown as { __slides: DeckStore }).__slides = store;
export { W, H };
