// The canvas: pointer gestures (select, move, resize, marquee, smart guides), and text editing
// through one hidden textarea. The caret and selection are drawn by us from the model,
// so typing behaves the same in Chromium, WebKit and Firefox.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DeckStore, Edit } from './store';
import { SlideView } from './SlideView';
import { W, H, bbox, snapTargets, bestSnap, El } from './model';
import { B, I, U, nextChar, prevChar, nextWord, prevWord, snapChar, wordAt, paraAt, htmlNodeToFlat, plainFlat, markAt, HNode } from './text';

const HANDLES: [string, number, number][] = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
const SNAP = 6;
type Guide = { dir: 'v' | 'h'; at: number };
type Drag =
  | { kind: 'move'; p0: { x: number; y: number }; before: string; o: El[]; moved: boolean }
  | { kind: 'resize'; h: string; p0: { x: number; y: number }; before: string; o: El }
  | { kind: 'marquee'; p0: { x: number; y: number }; add: Set<string> }
  | { kind: 'draw'; t: 'rect' | 'ellipse' | 'text'; p0: { x: number; y: number }; box: { x: number; y: number; w: number; h: number } | null }
  | { kind: 'text'; id: string; anchor: number };

// ---------- DOM <-> model positions ----------
function txOf(id: string): HTMLElement | null { return document.querySelector('.stage .slide [data-id="' + CSS.escape(id) + '"] .tx'); }

function domPoint(tx: HTMLElement, pos: number): [Node, number] {
  const ps = tx.querySelectorAll('p');
  for (const p of ps) {
    const o = +p.dataset.o!, spans = p.querySelectorAll<HTMLElement>('span[data-o]');
    const len = [...spans].reduce((n, s) => n + (s.textContent || '').length, 0);
    if (pos < o || pos > o + len) continue;
    if (!spans.length) return [p, 0];
    let last: [Node, number] | null = null;
    for (const s of spans) {
      const so = +s.dataset.o!, t = s.firstChild!, L = (t.textContent || '').length;
      if (pos >= so && pos < so + L) return [t, pos - so];
      if (pos === so + L) last = [t, L];
    }
    if (last) return last;
  }
  const lp = ps[ps.length - 1];
  return lp ? [lp, lp.childNodes.length] : [tx, 0];
}

function rectAt(tx: HTMLElement, pos: number): DOMRect | null {
  const [node, off] = domPoint(tx, pos);
  const r = document.createRange();
  if (node.nodeType !== 3) { const br = (node as Element).querySelector?.('br'); if (br) return br.getBoundingClientRect(); const pr = (node as Element).getBoundingClientRect(); return new DOMRect(pr.left, pr.top, 0, pr.height); }
  const L = node.textContent!.length;
  r.setStart(node, off); r.collapse(true);
  let rc = [...r.getClientRects()].filter((x) => x.height > 0);
  if (rc.length) return rc[rc.length - 1];
  // collapsed ranges have no box in some engines: measure the next or previous character
  if (off < L) { r.setStart(node, off); r.setEnd(node, off + 1); rc = [...r.getClientRects()].filter((x) => x.height > 0); if (rc.length) { const f = rc[0]; return new DOMRect(f.left, f.top, 0, f.height); } }
  if (off > 0) { r.setStart(node, off - 1); r.setEnd(node, off); rc = [...r.getClientRects()].filter((x) => x.height > 0); if (rc.length) { const f = rc[rc.length - 1]; return new DOMRect(f.right, f.top, 0, f.height); } }
  return null;
}

function rangeRects(tx: HTMLElement, a: number, b: number): DOMRect[] {
  if (a === b) return [];
  const [n1, o1] = domPoint(tx, a), [n2, o2] = domPoint(tx, b);
  const r = document.createRange();
  try { r.setStart(n1, o1); r.setEnd(n2, o2); } catch { return []; }
  return [...r.getClientRects()].filter((x) => x.width > 0.5 && x.height > 0);
}

function posFromNode(tx: HTMLElement, node: Node | null, off: number, total: number): number | null {
  if (!node || !tx.contains(node)) return null;
  if (node.nodeType === 3) { const s = node.parentElement?.closest<HTMLElement>('[data-o]'); return s ? +s.dataset.o! + off : null; }
  const el = node as HTMLElement;
  if (el.tagName === 'SPAN' && el.dataset.o) return +el.dataset.o + (off > 0 ? (el.textContent || '').length : 0);
  if (el.tagName === 'P') { const sp = el.querySelectorAll<HTMLElement>('span[data-o]'); if (!sp.length || off === 0) return +el.dataset.o!; const s = sp[Math.min(off, sp.length) - 1]; return +s.dataset.o! + (s.textContent || '').length; }
  const ps = tx.querySelectorAll<HTMLElement>('p');
  if (off >= ps.length) return total;
  return +ps[off].dataset.o!;
}

function hit(tx: HTMLElement, x: number, y: number, total: number): number | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
  let node: Node | null = null, off = 0;
  if (d.caretPositionFromPoint) { const cp = d.caretPositionFromPoint(x, y); if (cp) { node = cp.offsetNode; off = cp.offset; } }
  else if (d.caretRangeFromPoint) { const r = d.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
  const p = posFromNode(tx, node, off, total);
  if (p !== null) return p;
  const ps = tx.querySelectorAll('p');
  if (!ps.length) return 0;
  const first = ps[0].getBoundingClientRect(), last = ps[ps.length - 1].getBoundingClientRect();
  if (y < first.top) return 0;
  if (y > last.bottom) return total;
  return null;
}

export function Stage({ s }: { s: DeckStore }) {
  const ws = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const [scale, setScale] = useState(1);
  const [off, setOff] = useState({ x: 24, y: 24 });
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [drawBox, setDrawBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [caret, setCaret] = useState<{ x: number; y: number; h: number } | null>(null);
  const [selRects, setSelRects] = useState<{ x: number; y: number; w: number; h: number }[]>([]);
  const drag = useRef<Drag | null>(null);
  const lastDown = useRef<{ id: string; t: number; x: number; y: number; n: number } | null>(null);
  const goalX = useRef<number | null>(null);
  const composing = useRef(false);
  const mirror = useRef('');
  const ed = s.editing;

  // fit the 960x540 slide into the workspace
  useLayoutEffect(() => {
    const el = ws.current!;
    const fit = () => {
      const pad = el.clientWidth < 600 ? 10 : 32;
      const k = Math.max(0.1, Math.min((el.clientWidth - pad * 2) / W, (el.clientHeight - pad * 2) / H));
      setScale(k);
      const narrow = el.clientWidth < 600;
      setOff({ x: Math.max(pad, (el.clientWidth - W * k) / 2), y: narrow ? pad : Math.max(pad, (el.clientHeight - H * k) / 2) });
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const slideRect = () => (ws.current!.querySelector('.stage .slide') as HTMLElement).getBoundingClientRect();
  const toSlide = (cx: number, cy: number) => { const r = slideRect(); return { x: (cx - r.left) / scale, y: (cy - r.top) / scale }; };
  const total = () => s.flat().s.length;

  // a text box grows to fit its text while you type or paste, up to the bottom of the slide
  const fitFor = useRef<{ id: string; paras: unknown } | null>(null);
  useLayoutEffect(() => {
    if (!ed) { fitFor.current = null; return; }
    const tx = txOf(ed.id), e = s.el(ed.id); if (!tx || !e || e.type !== 'text') return;
    const prev = fitFor.current; fitFor.current = { id: ed.id, paras: e.paras };
    if (!prev || prev.id !== ed.id || prev.paras === e.paras) return; // only after the text itself changed
    let need = 16; for (const c of Array.from(tx.children)) need += (c as HTMLElement).offsetHeight;
    if (need > e.h + 1 && e.y + e.h < H) s.fitHeight(ed.id, Math.ceil(need));
  });

  // caret, selection highlight and the textarea mirror follow the model after every render
  useLayoutEffect(() => {
    if (!ed) { if (caret) setCaret(null); if (selRects.length) setSelRects([]); return; }
    const tx = txOf(ed.id); if (!tx) return;
    const sr = slideRect();
    const disp = ed.compose ? Math.min(ed.a, ed.f) + ed.compose.length : ed.f;
    const r = rectAt(tx, disp);
    const c = r ? { x: (r.left - sr.left) / scale, y: (r.top - sr.top) / scale, h: r.height / scale } : null;
    if (JSON.stringify(c) !== JSON.stringify(caret)) setCaret(c);
    const [a, b] = ed.a < ed.f ? [ed.a, ed.f] : [ed.f, ed.a];
    const rs = ed.compose ? [] : rangeRects(tx, a, b).map((x) => ({ x: (x.left - sr.left) / scale, y: (x.top - sr.top) / scale, w: x.width / scale, h: x.height / scale }));
    if (JSON.stringify(rs) !== JSON.stringify(selRects)) setSelRects(rs);
    const t = ta.current!;
    if (!composing.current) {
      const want = a === b ? '' : s.flat().s.slice(a, b);
      if (t.value !== want || mirror.current !== want) { t.value = want; mirror.current = want; }
      if (want) t.select();
    }
    const act = document.activeElement;
    if (act !== t && !(act instanceof HTMLInputElement || act instanceof HTMLSelectElement || (act instanceof HTMLTextAreaElement && act !== t))) t.focus({ preventScroll: true });
  });

  useEffect(() => { if (!ed) { goalX.current = null; if (document.activeElement === ta.current) ta.current!.blur(); } }, [ed]);

  // ---------- pointer ----------
  const onPointerDown = (ev: React.PointerEvent) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement;
    if (target.closest('.linked-chip, .linked-badge')) return;
    const p = toSlide(ev.clientX, ev.clientY);
    if (s.drawTool) {
      // the Rectangle or Ellipse tool is armed: this drag draws the shape, over whatever is under it
      ws.current!.setPointerCapture(ev.pointerId); ev.preventDefault();
      if (ed) s.stopEdit();
      drag.current = { kind: 'draw', t: s.drawTool, p0: p, box: null };
      return;
    }
    const h = target.closest<HTMLElement>('.handle');
    const elN = target.closest<HTMLElement>('.slide [data-id]');
    const id = elN?.dataset.id;
    const now = performance.now(), ld = lastDown.current;
    const multi = ld && id && ld.id === id && now - ld.t < 450 && Math.hypot(ev.clientX - ld.x, ev.clientY - ld.y) < 8 ? ld.n + 1 : 1;
    lastDown.current = id ? { id, t: now, x: ev.clientX, y: ev.clientY, n: multi } : null;
    ws.current!.setPointerCapture(ev.pointerId);
    ev.preventDefault();

    if (ed && id === ed.id) {
      // inside the box being edited: place the caret, select a word (2 clicks) or a paragraph (3)
      ta.current!.focus({ preventScroll: true });
      const tx = txOf(ed.id)!, pos = hit(tx, ev.clientX, ev.clientY, total());
      if (pos === null) return;
      const str = s.flat().s, q = snapChar(str, pos);
      goalX.current = null;
      if (multi === 2) { const [a, b] = wordAt(str, q); s.caret(a, b); drag.current = null; return; }
      if (multi >= 3) { const [a, b] = paraAt(str, q); s.caret(a, b); drag.current = null; return; }
      if (ev.shiftKey) { s.caret(ed.a, q); drag.current = { kind: 'text', id: ed.id, anchor: ed.a }; return; }
      s.caret(q, q); drag.current = { kind: 'text', id: ed.id, anchor: q };
      return;
    }
    if (ed) s.stopEdit();
    if (h && s.sel.size === 1) {
      const e = s.selected[0];
      drag.current = { kind: 'resize', h: h.dataset.h!, p0: p, before: s.gestureStart(), o: { ...e } };
      return;
    }
    if (id) {
      const e = s.el(id)!;
      if (multi >= 2 && !ev.shiftKey && e.type !== 'chart' && e.type !== 'table') {
        // second click on a box: start typing where the pointer is (focus inside the gesture, for phones)
        ta.current!.focus({ preventScroll: true });
        s.startEdit(id, 0);
        // the caret goes where the pointer is, at once, so a key pressed right after (Ctrl+A, typing) is not undone by a late update
        const place = () => {
          const tx = txOf(id); if (!tx || !s.editing) return false;
          const pos = hit(tx, ev.clientX, ev.clientY, total());
          const q = pos === null ? total() : snapChar(s.flat().s, pos);
          s.caret(q, q); return true;
        };
        if (!place()) requestAnimationFrame(() => { if (s.editing && s.editing.a === 0 && s.editing.f === 0) place(); });
        drag.current = null;
        return;
      }
      if (ev.shiftKey) { const n = new Set(s.sel); n.has(id) ? n.delete(id) : n.add(id); s.select([...n]); return; }
      if (!s.sel.has(id)) s.select([id]);
      drag.current = { kind: 'move', p0: p, before: s.gestureStart(), o: s.selected.map((x) => ({ ...x })), moved: false };
      return;
    }
    if (!ev.shiftKey) s.select([]);
    drag.current = { kind: 'marquee', p0: p, add: ev.shiftKey ? new Set(s.sel) : new Set() };
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if (d.kind === 'text') {
      const tx = txOf(d.id); if (!tx) return;
      const pos = hit(tx, ev.clientX, ev.clientY, total());
      if (pos !== null) s.caret(d.anchor, snapChar(s.flat().s, pos));
      return;
    }
    if (d.kind === 'draw') {
      const q = toSlide(ev.clientX, ev.clientY);
      let w = q.x - d.p0.x, h = q.y - d.p0.y;
      if (ev.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      const bx = { x: Math.min(d.p0.x, d.p0.x + w), y: Math.min(d.p0.y, d.p0.y + h), w: Math.abs(w), h: Math.abs(h) };
      d.box = bx; setDrawBox(bx);
      return;
    }
    const p = toSlide(ev.clientX, ev.clientY), dx = p.x - d.p0.x, dy = p.y - d.p0.y, thr = SNAP / scale, g: Guide[] = [];
    if (d.kind === 'move') {
      if (!d.moved && Math.hypot(dx, dy) * scale < 3) return;
      d.moved = true;
      const b0 = bbox(d.o), t = snapTargets(s.slide, s.sel);
      let nx = b0.x + dx, ny = b0.y + dy;
      if (!ev.altKey) {
        const sx = bestSnap([nx, nx + b0.w / 2, nx + b0.w], t.xs, thr); if (sx) { nx += sx.d; g.push({ dir: 'v', at: sx.at }); }
        const sy = bestSnap([ny, ny + b0.h / 2, ny + b0.h], t.ys, thr); if (sy) { ny += sy.d; g.push({ dir: 'h', at: sy.at }); }
      }
      const ddx = Math.round(nx - b0.x), ddy = Math.round(ny - b0.y);
      for (const o of d.o) { const e = s.el(o.id); if (e) { e.x = o.x + ddx; e.y = o.y + ddy; } }
    } else if (d.kind === 'resize') {
      const o = d.o, e = s.el(o.id); if (!e) return;
      const k = d.h, t = snapTargets(s.slide, new Set([e.id]));
      let l = o.x, r = o.x + o.w, tp = o.y, bt = o.y + o.h;
      if (k.includes('w')) l += dx; if (k.includes('e')) r += dx; if (k.includes('n')) tp += dy; if (k.includes('s')) bt += dy;
      if (ev.shiftKey && k.length === 2 && o.w && o.h) { const ar = o.w / o.h; const nw = r - l; const nh = nw / ar; if (k.includes('n')) tp = bt - nh; else bt = tp + nh; }
      if (!ev.altKey) {
        const one = (v: number, xs: number[], dir: 'v' | 'h') => { const sn = bestSnap([v], xs, thr); if (sn) { g.push({ dir, at: sn.at }); return v + sn.d; } return v; };
        if (k.includes('w')) l = one(l, t.xs, 'v'); if (k.includes('e')) r = one(r, t.xs, 'v');
        if (k.includes('n')) tp = one(tp, t.ys, 'h'); if (k.includes('s')) bt = one(bt, t.ys, 'h');
      }
      const MIN = 8;
      if (r - l < MIN) { if (k.includes('w')) l = r - MIN; else r = l + MIN; }
      if (bt - tp < MIN) { if (k.includes('n')) tp = bt - MIN; else bt = tp + MIN; }
      Object.assign(e, { x: Math.round(l), y: Math.round(tp), w: Math.round(r - l), h: Math.round(bt - tp) });
    } else if (d.kind === 'marquee') {
      const m = { x: Math.min(p.x, d.p0.x), y: Math.min(p.y, d.p0.y), w: Math.abs(dx), h: Math.abs(dy) };
      setMarquee(m);
      const hitIds = s.slide.els.filter((e) => e.x < m.x + m.w && e.x + e.w > m.x && e.y < m.y + m.h && e.y + e.h > m.y).map((e) => e.id);
      s.select([...new Set([...d.add, ...hitIds])]);
      return;
    }
    setGuides(g);
    s.emit();
  };

  const onPointerUp = () => {
    const d = drag.current; drag.current = null;
    setGuides([]); setMarquee(null); setDrawBox(null);
    if (!d) return;
    if (d.kind === 'draw') {
      // a drag draws that box; a click drops the default size centred on the click
      if (d.t === 'text') {
        // a text box is as wide as the drag (or 300 for a click) and starts one line tall; it grows as you type
        const w = d.box && d.box.w * scale >= 4 ? Math.max(40, d.box.w) : 300, h = d.box && d.box.h * scale >= 4 ? Math.max(40, d.box.h) : 56;
        const x = d.box && d.box.w * scale >= 4 ? d.box.x : d.p0.x, y = d.box && d.box.h * scale >= 4 ? d.box.y : d.p0.y - 20;
        s.addShapeAt('text', Math.min(W - w, Math.max(0, x)), Math.min(H - h, Math.max(0, y)), w, h);
      } else if (d.box && d.box.w * scale >= 4 && d.box.h * scale >= 4) s.addShapeAt(d.t, d.box.x, d.box.y, Math.max(8, d.box.w), Math.max(8, d.box.h));
      else { const w = d.t === 'rect' ? 200 : 140, h = 140; s.addShapeAt(d.t, Math.min(W - w, Math.max(0, d.p0.x - w / 2)), Math.min(H - h, Math.max(0, d.p0.y - h / 2)), w, h); }
      return;
    }
    if (d.kind === 'move' && d.moved) s.gestureEnd(d.o.length > 1 ? 'Move ' + d.o.length + ' objects' : 'Move', d.before);
    else if (d.kind === 'resize') s.gestureEnd('Resize', d.before);
  };

  // ---------- keyboard inside a text box ----------
  const lineMove = (dir: -1 | 1, extend: boolean) => {
    const e = s.editing!; const tx = txOf(e.id)!; const L = total();
    const r = rectAt(tx, e.f); if (!r) return;
    if (goalX.current === null) goalX.current = r.left;
    const y = dir < 0 ? r.top - r.height * 0.5 : r.bottom + r.height * 0.5;
    let pos = hit(tx, goalX.current, y, L);
    const pr = pos === null ? null : rectAt(tx, pos);
    if (pos === null || (pr && Math.abs(pr.top - r.top) < 2)) pos = dir < 0 ? 0 : L;
    pos = snapChar(s.flat().s, pos);
    const keep = goalX.current;
    s.caret(extend ? e.a : pos, pos);
    goalX.current = keep;
  };
  const lineEdge = (end: boolean, extend: boolean) => {
    const e = s.editing!; const tx = txOf(e.id)!; const L = total(), str = s.flat().s;
    const r = rectAt(tx, e.f); if (!r) return;
    const box = tx.getBoundingClientRect();
    let pos = hit(tx, end ? box.right - 2 : box.left + 2, r.top + r.height / 2, L);
    const [pa, pb] = paraAt(str, e.f);
    if (pos === null || pos < pa || pos > pb) pos = end ? pb : pa;
    s.caret(extend ? e.a : pos, pos);
  };

  const onKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const e = s.editing; if (!e) return;
    if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
    const mod = ev.ctrlKey || ev.metaKey, k = ev.key, str = s.flat().s, sh = ev.shiftKey;
    const word = ev.altKey || (ev.ctrlKey && !ev.metaKey);
    const go = (pos: number) => { goalX.current = null; s.caret(sh ? e.a : pos, pos); };
    const collapsed = e.a === e.f, lo = Math.min(e.a, e.f), hi = Math.max(e.a, e.f);
    let handled = true;
    if (mod && k.toLowerCase() === 'z') sh ? s.redo() : s.undo();
    else if (mod && k.toLowerCase() === 'y') s.redo();
    else if (mod && k.toLowerCase() === 'b') s.toggle(B, 'Bold');
    else if (mod && k.toLowerCase() === 'i') s.toggle(I, 'Italic');
    else if (mod && k.toLowerCase() === 'u') s.toggle(U, 'Underline');
    else if (mod && k.toLowerCase() === 'a') { goalX.current = null; s.caret(0, str.length); }
    else if (mod && (k.toLowerCase() === 'c' || k.toLowerCase() === 'x' || k.toLowerCase() === 'v')) handled = false; // native clipboard events
    else if (k === 'Escape') { const id = e.id; s.stopEdit(); if (s.el(id)) s.select([id]); }
    else if (k === 'Enter') s.newParagraph();
    else if (k === 'Tab') s.type('\t');
    else if (k === 'Backspace') s.deleteDir(-1, word);
    else if (k === 'Delete') s.deleteDir(1, word);
    else if (k === 'ArrowLeft') go(!sh && !collapsed && !word ? lo : word ? prevWord(str, e.f) : prevChar(str, e.f));
    else if (k === 'ArrowRight') go(!sh && !collapsed && !word ? hi : word ? nextWord(str, e.f) : nextChar(str, e.f));
    else if (k === 'ArrowUp') { if (mod) go(0); else lineMove(-1, sh); }
    else if (k === 'ArrowDown') { if (mod) go(str.length); else lineMove(1, sh); }
    else if (k === 'Home') { goalX.current = null; if (mod) go(0); else lineEdge(false, sh); }
    else if (k === 'End') { goalX.current = null; if (mod) go(str.length); else lineEdge(true, sh); }
    else if (k === 'PageUp') go(0);
    else if (k === 'PageDown') go(str.length);
    else handled = false;
    if (handled) { ev.preventDefault(); ev.stopPropagation(); }
  };

  useEffect(() => {
    const t = ta.current!;
    const bi = (ev: InputEvent) => {
      if (!s.editing) return;
      const it = ev.inputType;
      if (it === 'insertCompositionText' || it === 'insertFromComposition' || it === 'deleteCompositionText' || ev.isComposing) return;
      ev.preventDefault();
      if (it === 'insertText' || it === 'insertReplacementText') { const d = ev.data ?? ev.dataTransfer?.getData('text/plain') ?? ''; if (d) s.type(d); }
      else if (it === 'insertParagraph' || it === 'insertLineBreak') s.newParagraph();
      else if (it === 'deleteContentBackward') s.deleteDir(-1);
      else if (it === 'deleteContentForward') s.deleteDir(1);
      else if (it.startsWith('deleteWordBackward') || it === 'deleteSoftLineBackward' || it === 'deleteHardLineBackward') s.deleteDir(-1, true);
      else if (it.startsWith('deleteWordForward') || it === 'deleteSoftLineForward' || it === 'deleteHardLineForward') s.deleteDir(1, true);
      else if (it === 'deleteByCut') s.deleteDir(-1);
      else if (it === 'historyUndo') s.undo();
      else if (it === 'historyRedo') s.redo();
      else if (it === 'formatBold') s.toggle(B, 'Bold');
      else if (it === 'formatItalic') s.toggle(I, 'Italic');
      else if (it === 'formatUnderline') s.toggle(U, 'Underline');
    };
    const input = () => { if (!composing.current) { t.value = mirror.current; if (mirror.current) t.select(); } };
    const cs = () => {
      composing.current = true;
      const e = s.editing; if (e && e.a !== e.f) s.deleteDir(-1);
      s.setCompose('');
    };
    const cu = (ev: CompositionEvent) => { s.setCompose(ev.data || ''); };
    const ce = (ev: CompositionEvent) => {
      composing.current = false;
      s.setCompose(null);
      if (ev.data) s.type(ev.data);
      t.value = ''; mirror.current = '';
    };
    const copy = (ev: ClipboardEvent) => {
      const c = s.clipboard(); if (!c) return;
      ev.preventDefault();
      ev.clipboardData?.setData('text/plain', c.plain);
      ev.clipboardData?.setData('text/html', c.html);
      if (ev.type === 'cut') s.deleteDir(-1);
    };
    const paste = (ev: ClipboardEvent) => {
      if (!s.editing) return;
      ev.preventDefault();
      const dt = ev.clipboardData; if (!dt) return;
      const html = dt.getData('text/html'), plain = dt.getData('text/plain');
      let ins;
      if (html) {
        // DOMParser builds an inert document: scripts do not run and images do not load
        const doc = new DOMParser().parseFromString(html, 'text/html');
        ins = htmlNodeToFlat(doc.body as unknown as HNode);
        if (!ins.s && plain) ins = null;
      }
      if (!ins) { const f = s.flat(); ins = plainFlat(plain, markAt(f, Math.min(s.editing.a, s.editing.f))); }
      if (ins.s) s.insertFlat(ins, ins.s.length > 2000 ? 'Paste ' + ins.s.length.toLocaleString('en-US') + ' characters' : 'Paste');
    };
    t.addEventListener('beforeinput', bi);
    t.addEventListener('input', input);
    t.addEventListener('compositionstart', cs);
    t.addEventListener('compositionupdate', cu);
    t.addEventListener('compositionend', ce);
    t.addEventListener('copy', copy);
    t.addEventListener('cut', copy);
    t.addEventListener('paste', paste);
    return () => {
      t.removeEventListener('beforeinput', bi); t.removeEventListener('input', input);
      t.removeEventListener('compositionstart', cs); t.removeEventListener('compositionupdate', cu); t.removeEventListener('compositionend', ce);
      t.removeEventListener('copy', copy); t.removeEventListener('cut', copy); t.removeEventListener('paste', paste);
    };
  }, [s]);

  const sel = ed ? [] : s.selected;
  const b = sel.length ? bbox(sel) : null;
  const compose = ed && ed.compose !== null ? { at: Math.min(ed.a, ed.f), text: ed.compose } : null;
  const linked = s.slide.els.filter((e) => e.link);

  return (
    <div
      ref={ws}
      className={'workspace' + (s.drawTool ? ' drawing' : '')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="stage" style={{ left: off.x, top: off.y, width: W, height: H, transform: 'scale(' + scale + ')' }}>
        <SlideView slide={s.slide} compose={compose} editId={ed?.id} />
        <div className="overlay" aria-hidden="true">
          {ed && (() => { const e = s.el(ed.id); return e ? <div className="editbox" style={{ left: e.x, top: e.y, width: e.w, height: e.h }} /> : null; })()}
          {selRects.map((r, i) => <div key={i} className="textsel" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />)}
          {caret && <div className={'caret' + (ed && ed.compose !== null ? ' composing' : '')} style={{ left: caret.x, top: caret.y, height: caret.h, width: Math.max(1.5, 1.5 / scale) }} />}
          {b && <div className="selbox" style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderWidth: 1 / scale }} />}
          {b && sel.length === 1 && HANDLES.map(([k, fx, fy]) => (
            <div key={k} className="handle" data-h={k} style={{ left: b.x + fx * b.w, top: b.y + fy * b.h, cursor: k + '-resize', transform: 'translate(-50%,-50%) scale(' + 1 / scale + ')' }} />
          ))}
          {guides.map((g, i) => <div key={i} className={'sguide ' + g.dir} style={g.dir === 'v' ? { left: g.at, width: Math.max(1, 1 / scale) } : { top: g.at, height: Math.max(1, 1 / scale) }} />)}
          {drawBox && <div className="drawbox" style={{ left: drawBox.x, top: drawBox.y, width: drawBox.w, height: drawBox.h, borderRadius: s.drawTool === 'ellipse' ? '50%' : 0, borderStyle: s.drawTool === 'text' ? 'dotted' : undefined }} />}
          {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        </div>
        {linked.map((e) => {
          const v = s.live.get(e.id);
          const stale = v && v.ok && v.stale, err = v && !v.ok;
          if (!stale && !err && !s.sel.has(e.id)) return null;
          if (!s.sel.has(e.id)) return (
            <button type="button" key={e.id} className={'linked-badge' + (err ? ' err' : '')} title={err ? 'Link broken: ' + (v as { error: string }).error : 'The sheet changed. Click to update.'} aria-label={err ? 'Link broken' : 'The sheet changed: update this object'}
              style={{ left: e.x + e.w, top: e.y, transform: 'translate(-50%, -50%) scale(' + Math.min(2.2, 1 / scale) + ')' }}
              onMouseDown={(ev) => ev.stopPropagation()} onClick={() => (err ? s.select([e.id]) : s.updateLinked([e.id]))}>{err ? '!' : '↻'}</button>
          );
          return (
            <div key={e.id} className={'linked-chip' + (stale ? ' stale' : '') + (err ? ' err' : '')} style={{ left: e.x + e.w, top: e.y - 6, transform: 'translate(-100%, -100%) scale(' + Math.min(2.2, 1 / scale) + ')' }}>
              <span>{err ? 'Link broken: ' + (v as { error: string }).error : stale ? 'The sheet changed' : 'Linked to ' + e.link!.sheet + '!' + e.link!.range}</span>
              {stale && <button type="button" onClick={() => s.updateLinked([e.id])}>Update</button>}
              <a href={'/sheets#' + encodeURIComponent(e.link!.sheet) + '!' + e.link!.range} target="_blank" rel="noopener">Open sheet</a>
            </div>
          );
        })}
      </div>
      <textarea
        ref={ta}
        className="ime"
        aria-label={ed ? 'Text box editor' : 'Text input'}
        autoCapitalize="sentences"
        autoComplete="off"
        spellCheck={false}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onBlur={() => { /* clicking the stoolbar keeps editing; the next canvas click decides */ }}
        style={caret ? { left: off.x + caret.x * scale, top: off.y + caret.y * scale, height: Math.max(16, caret.h * scale) } : { left: 0, top: 0 }}
      />
    </div>
  );
}

export type { Edit };
