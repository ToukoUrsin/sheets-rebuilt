// The virtualised grid: only the cells in view exist in the DOM, at any size of sheet.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, PointerEvent as RPE, KeyboardEvent, MouseEvent as RME } from 'react';
import type { App } from '../state/app';
import { rangeLabel } from '../state/app';
import { ROW_H, HEADER_H, ROWHEAD_W } from '../state/doc';
import { colToName, localKey, keyCol } from '../engine/address';
import { display } from '../engine/format';
import { isError, CellError } from '../engine/values';
import { FormulaInput, textWidth } from './FormulaInput';
import { findRefs } from './formulaText';

function bsearch(xs: Float64Array, x: number) {
  let lo = 0, hi = xs.length - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid - 1; }
  return lo;
}

type Drag =
  | { kind: 'select' }
  | { kind: 'point'; r: number; c: number }
  | { kind: 'fill' }
  | { kind: 'cols'; from: number }
  | { kind: 'rows'; from: number }
  | { kind: 'resize'; col: number; x0: number; w0: number };

export function Grid({ app, onMenu }: { app: App; onMenu: (x: number, y: number) => void }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const colHeadRef = useRef<HTMLDivElement>(null);
  const rowHeadRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, w: 1200, h: 800 });
  const drag = useRef<Drag | null>(null);
  const touch = useRef<{ x: number; y: number; r: number; c: number; moved: boolean } | null>(null);
  const touchAt = useRef(-1e9); // last touch pointerdown, to tell a long press from a double tap
  const [guide, setGuide] = useState<number | null>(null);
  const raf = useRef(0);

  const sheet = app.sheet;
  const rows = app.rowCount(), cols = app.colCount();
  const ui = app.doc.ui.get(sheet);
  const colX = useMemo(() => {
    const a = new Float64Array(cols + 1);
    for (let c = 0; c < cols; c++) a[c + 1] = a[c] + app.doc.width(sheet, c);
    return a;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.version, sheet, cols]);
  const totalW = colX[cols], totalH = rows * ROW_H;

  useEffect(() => {
    app.focusGrid = () => bodyRef.current?.focus({ preventScroll: true });
    const el = bodyRef.current!;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    el.focus({ preventScroll: true });
    return () => ro.disconnect();
  }, [app]);

  // clipboard: native events, so Ctrl+C / Ctrl+V and the browser menu both work
  useEffect(() => {
    const ours = () => document.activeElement === bodyRef.current;
    const onCopy = (e: ClipboardEvent) => { if (!ours()) return; e.preventDefault(); e.clipboardData?.setData('text/plain', app.copyText(false)); };
    const onCut = (e: ClipboardEvent) => { if (!ours()) return; e.preventDefault(); e.clipboardData?.setData('text/plain', app.copyText(true)); };
    const onPaste = (e: ClipboardEvent) => { if (!ours()) return; e.preventDefault(); app.paste(e.clipboardData?.getData('text/plain') ?? ''); };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCut); document.removeEventListener('paste', onPaste); };
  }, [app]);

  // reset scroll when switching sheets
  useLayoutEffect(() => {
    const el = bodyRef.current!;
    el.scrollTop = 0; el.scrollLeft = 0;
    setView((v) => ({ ...v, top: 0, left: 0 }));
    applyHeaders(0, 0);
  }, [sheet]);

  // keep the moving cell in view
  const target = app.sel.r1 === app.sel.r2 && app.sel.c1 === app.sel.c2 ? { r: app.sel.ar, c: app.sel.ac } : app.focusEnd;
  useLayoutEffect(() => {
    const el = bodyRef.current!;
    if (drag.current) return;
    const { r, c } = target;
    if (r < 0 || c < 0 || c >= cols) return;
    const y = r * ROW_H, x = colX[c], w = colX[c + 1] - colX[c];
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H - el.clientHeight;
    if (x < el.scrollLeft) el.scrollLeft = x;
    else if (x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.min(x, x + w - el.clientWidth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.r, target.c, sheet]);

  function applyHeaders(top: number, left: number) {
    if (colHeadRef.current) colHeadRef.current.style.transform = `translateX(${-left}px)`;
    if (rowHeadRef.current) rowHeadRef.current.style.transform = `translateY(${-top}px)`;
  }
  const onScroll = () => {
    const el = bodyRef.current!;
    applyHeaders(el.scrollTop, el.scrollLeft);
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => setView((v) => ({ ...v, top: el.scrollTop, left: el.scrollLeft })));
  };

  // visible window (+ overscan)
  const r0 = Math.max(0, Math.floor(view.top / ROW_H) - 3);
  const r1 = Math.min(rows - 1, Math.ceil((view.top + view.h) / ROW_H) + 3);
  const c0 = Math.max(0, bsearch(colX, view.left) - 1);
  const c1 = Math.min(cols - 1, bsearch(colX, view.left + view.w) + 1);

  const hit = (e: { clientX: number; clientY: number }) => {
    const el = bodyRef.current!;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left + el.scrollLeft, y = e.clientY - rect.top + el.scrollTop;
    return { r: Math.max(0, Math.min(rows - 1, Math.floor(y / ROW_H))), c: Math.max(0, Math.min(cols - 1, bsearch(colX, x))) };
  };

  const autoScroll = (e: RPE) => {
    const el = bodyRef.current!;
    const rect = el.getBoundingClientRect();
    if (e.clientY > rect.bottom - 16) el.scrollTop += ROW_H;
    else if (e.clientY < rect.top + 8) el.scrollTop -= ROW_H;
    if (e.clientX > rect.right - 16) el.scrollLeft += 40;
    else if (e.clientX < rect.left + 8) el.scrollLeft -= 40;
  };

  // ---------- body pointer ----------
  const onBodyDown = (e: RPE<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.fi, .err-tip')) return;
    const { r, c } = hit(e);
    if (e.pointerType === 'touch') { touch.current = { x: e.clientX, y: e.clientY, r, c, moved: false }; touchAt.current = performance.now(); return; }
    const pr = app.pointRef;
    if (app.editing && e.shiftKey && pr && app.caret === pr.end && app.pointAt(pr.r, pr.c, r, c)) { e.preventDefault(); return; }
    if (app.editing && app.pointAt(r, c)) {
      e.preventDefault();
      drag.current = { kind: 'point', r, c };
      bodyRef.current!.setPointerCapture(e.pointerId);
      return;
    }
    e.preventDefault();
    if (app.editing) app.commitEdit();
    app.select(r, c, e.shiftKey);
    bodyRef.current!.focus({ preventScroll: true });
    drag.current = { kind: 'select' };
    bodyRef.current!.setPointerCapture(e.pointerId);
  };
  const onBodyMove = (e: RPE<HTMLDivElement>) => {
    const t = touch.current;
    if (t && (Math.abs(e.clientX - t.x) > 8 || Math.abs(e.clientY - t.y) > 8)) t.moved = true;
    const d = drag.current;
    if (!d) return;
    autoScroll(e);
    const { r, c } = hit(e);
    if (d.kind === 'select') { if (r !== app.focusEnd.r || c !== app.focusEnd.c) app.select(r, c, true); }
    else if (d.kind === 'point') app.pointAt(d.r, d.c, r, c);
    else if (d.kind === 'fill') app.setFillPreview(r, c);
  };
  const onBodyUp = (e: RPE<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'fill') app.applyFill();
    const t = touch.current;
    touch.current = null;
    if (t && !t.moved && e.pointerType === 'touch') {
      const { r, c } = t;
      const s = app.sel;
      if (app.editing) {
        if (app.pointAt(r, c)) return;
        app.commitEdit();
      }
      if (s.r1 === s.r2 && s.c1 === s.c2 && s.ar === r && s.ac === c && !app.editing) app.startEdit('cell');
      else app.select(r, c);
    }
  };
  const onFillDown = (e: RPE<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (app.editing) app.commitEdit();
    drag.current = { kind: 'fill' };
    bodyRef.current!.setPointerCapture(e.pointerId);
  };

  // ---------- headers ----------
  const colFromX = (clientX: number) => {
    const rect = bodyRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(cols - 1, bsearch(colX, clientX - rect.left + bodyRef.current!.scrollLeft)));
  };
  const rowFromY = (clientY: number) => {
    const rect = bodyRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(rows - 1, Math.floor((clientY - rect.top + bodyRef.current!.scrollTop) / ROW_H)));
  };
  const onColDown = (e: RPE<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.target as HTMLElement;
    const handle = target.dataset.resize;
    if (handle !== undefined) {
      const col = Number(handle);
      drag.current = { kind: 'resize', col, x0: e.clientX, w0: app.doc.width(sheet, col) };
      setGuide(colX[col + 1]);
    } else {
      if (app.editing) app.commitEdit();
      const c = colFromX(e.clientX);
      app.selectColumn(c, e.shiftKey);
      drag.current = { kind: 'cols', from: e.shiftKey ? app.sel.ac : c };
      bodyRef.current!.focus({ preventScroll: true });
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onColMove = (e: RPE<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'resize') setGuide(colX[d.col] + Math.max(24, d.w0 + e.clientX - d.x0));
    else if (d.kind === 'cols') { autoScroll(e); const c = colFromX(e.clientX); app.selectColumn(c, true); app.sel = { ...app.sel, ac: d.from }; }
  };
  const onColUp = (e: RPE<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'resize') { setGuide(null); app.resizeColumn(d.col, d.w0 + e.clientX - d.x0); }
  };
  const autofit = (col: number) => {
    const s = app.doc.wb.sheet(sheet);
    let w = 40;
    if (s) for (const [k] of s.cells) if (keyCol(k) === col) {
      const r = Math.floor(k / 1024);
      const st = ui?.styles.get(k);
      const t = display(app.doc.wb.value(sheet, r, col), st).text;
      w = Math.max(w, textWidth(t, (st?.b ? '600 ' : '') + '13px Inter, system-ui, sans-serif') + 14);
    }
    app.resizeColumn(col, Math.min(600, w));
  };
  const onRowDown = (e: RPE<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (app.editing) app.commitEdit();
    const r = rowFromY(e.clientY);
    app.selectRow(r, e.shiftKey);
    drag.current = { kind: 'rows', from: e.shiftKey ? app.sel.ar : r };
    bodyRef.current!.focus({ preventScroll: true });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onRowMove = (e: RPE<HTMLDivElement>) => {
    const d = drag.current;
    if (d?.kind !== 'rows') return;
    autoScroll(e);
    app.selectRow(rowFromY(e.clientY), true);
    app.sel = { ...app.sel, ar: d.from };
  };

  // ---------- keyboard ----------
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (app.editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const page = Math.max(1, Math.floor(view.h / ROW_H) - 1);
    let handled = true;
    if (arrows[k]) app.move(arrows[k][0], arrows[k][1], e.shiftKey, mod);
    else if (k === 'Enter') { if (e.shiftKey) app.advance(-1, 0); else app.startEdit('cell'); }
    else if (k === 'Tab') app.advance(0, e.shiftKey ? -1 : 1);
    else if (k === 'F2') app.startEdit('cell');
    else if (k === 'Escape') { if (app.clip) { app.clip = null; app.emit(); } else handled = false; }
    else if (k === 'Delete' || k === 'Backspace') app.clearSelection();
    else if (k === 'PageDown') app.move(page, 0, e.shiftKey, false);
    else if (k === 'PageUp') app.move(-page, 0, e.shiftKey, false);
    else if (k === 'Home') { if (mod) app.select(0, 0, e.shiftKey); else app.select(app.sel.ar, 0, e.shiftKey); }
    else if (k === 'End') { const ext = app.doc.wb.extent(sheet); if (mod) app.select(Math.max(0, ext.rows), Math.max(0, ext.cols), e.shiftKey); else app.select(app.sel.ar, Math.max(0, ext.cols), e.shiftKey); }
    else if (mod && (k === 'z' || k === 'Z')) { if (e.shiftKey) app.redo(); else app.undo(); }
    else if (mod && (k === 'y' || k === 'Y')) app.redo();
    else if (mod && (k === 'a' || k === 'A')) app.selectAll();
    else if (mod && (k === 'b' || k === 'B')) app.toggle('b', 'Bold');
    else if (mod && (k === 'i' || k === 'I')) app.toggle('i', 'Italic');
    else if (mod && (k === 'd' || k === 'D')) app.fillDown();
    else if (mod && e.shiftKey && e.code === 'Digit1') app.setStyle({ fmt: 'number', dec: undefined }, 'Number format');
    else if (mod && e.shiftKey && e.code === 'Digit4') app.setStyle({ fmt: 'currency', dec: undefined }, 'Currency format');
    else if (mod && e.shiftKey && e.code === 'Digit5') app.setStyle({ fmt: 'percent', dec: undefined }, 'Percent format');
    else if (e.altKey && e.shiftKey && e.code === 'Digit5') app.toggle('s', 'Strikethrough');
    else if (mod && (k === '/' || k === '?')) { app.dialog = 'shortcuts'; app.emit(); }
    else if (!mod && !e.altKey && k.length === 1) app.startEdit('cell', k);
    else handled = false;
    if (handled) e.preventDefault();
  };

  // ---------- render ----------
  const s = app.sel;
  const ed = app.editing;
  const cells = [];
  const wb = app.doc.wb;
  const sheetData = wb.sheet(sheet);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const k = localKey(r, c);
      const cell = sheetData?.cells.get(k);
      const st = ui?.styles.get(k);
      if (!cell && !st?.fill) continue;
      if (ed && ed.sheet === sheet && ed.r === r && ed.c === c && ed.source === 'cell') continue;
      const v = cell ? cell.value : null;
      const d = display(v, st);
      let w = colX[c + 1] - colX[c];
      // text spills into empty neighbours on the right, like the original
      if (d.align === 'left' && typeof v === 'string' && !st?.fill) {
        let cc = c + 1;
        while (cc < cols && cc <= c1 + 8 && !sheetData?.cells.has(localKey(r, cc)) && textWidth(d.text) + 8 > w) { w += colX[cc + 1] - colX[cc]; cc++; }
      }
      cells.push(
        <div
          key={k}
          className={'cell' + (d.error ? ' err' : '') + (w > colX[c + 1] - colX[c] ? ' spill' : '')}
          style={{
            left: colX[c], top: r * ROW_H, width: w,
            textAlign: d.align,
            fontWeight: st?.b ? 600 : undefined,
            fontStyle: st?.i ? 'italic' : undefined,
            textDecoration: st?.s ? 'line-through' : undefined,
            color: d.error ? undefined : st?.color,
            background: st?.fill,
          }}
        >{d.text}</div>,
      );
    }
  }
  // vertical grid lines (rows use a repeating background)
  const vlines = [];
  for (let c = c0; c <= c1; c++) vlines.push(<div key={c} className="vline" style={{ left: colX[c + 1] - 1 }} />);

  const rect = (r1_: number, c1_: number, r2_: number, c2_: number) => ({ left: colX[c1_], top: r1_ * ROW_H, width: colX[Math.min(cols, c2_ + 1)] - colX[c1_], height: (r2_ - r1_ + 1) * ROW_H });
  const multi = s.r1 !== s.r2 || s.c1 !== s.c2;
  const active = rect(s.ar, s.ac, s.ar, s.ac);
  const fillPrev = app.fill;
  const clip = app.clip && app.clip.sheet === sheet ? app.clip : null;
  const editingHere = ed && ed.sheet === sheet && ed.source === 'cell';
  const shownName = wb.sheet(sheet)?.name.toLowerCase();
  const refBoxes = ed ? findRefs(ed.text).filter((r) => (r.sheet ? r.sheet.toLowerCase() === shownName : ed.sheet === sheet)) : [];
  const activeVal = !ed ? wb.value(sheet, s.ar, s.ac) : null;
  const errTip = isError(activeVal) && !multi ? (activeVal as CellError) : null;

  const colHeads = [];
  for (let c = c0; c <= c1; c++) {
    const on = c >= s.c1 && c <= s.c2;
    const full = on && s.r1 === 0 && s.r2 === rows - 1;
    colHeads.push(
      <div key={c} className={'ch' + (on ? ' on' : '') + (full ? ' full' : '')} style={{ left: colX[c], width: colX[c + 1] - colX[c] }}>
        {colToName(c)}
        <div className="rz" data-resize={c} onDoubleClick={(e) => { e.stopPropagation(); autofit(c); }} title="Drag to resize, double-click to fit" />
      </div>,
    );
  }
  const rowHeads = [];
  for (let r = r0; r <= r1; r++) {
    const on = r >= s.r1 && r <= s.r2;
    const full = on && s.c1 === 0 && s.c2 === cols - 1;
    rowHeads.push(<div key={r} className={'rh' + (on ? ' on' : '') + (full ? ' full' : '')} style={{ top: r * ROW_H }}>{r + 1}</div>);
  }

  return (
    <div className="grid" style={{ ['--rowhead' as string]: ROWHEAD_W + 'px', ['--head' as string]: HEADER_H + 'px' }}>
      <div className="corner" onPointerDown={(e) => { e.preventDefault(); app.selectAll(); app.focusGrid(); }} title="Select all" />
      <div className="colhead" onPointerDown={onColDown} onPointerMove={onColMove} onPointerUp={onColUp}>
        <div ref={colHeadRef} className="strip" style={{ width: totalW }}>{colHeads}</div>
      </div>
      <div className="rowhead" onPointerDown={onRowDown} onPointerMove={onRowMove} onPointerUp={() => (drag.current = null)}>
        <div ref={rowHeadRef} className="strip" style={{ height: totalH }}>{rowHeads}</div>
      </div>
      <div
        ref={bodyRef}
        className="body"
        tabIndex={0}
        role="grid"
        aria-label={'Sheet ' + (sheetData?.name ?? '') + ', selected ' + rangeLabel(s)}
        aria-rowcount={rows}
        aria-colcount={cols}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onPointerDown={onBodyDown}
        onPointerMove={onBodyMove}
        onPointerUp={onBodyUp}
        onPointerCancel={() => { drag.current = null; touch.current = null; }}
        onDoubleClick={(e: RME) => { if ((e.target as HTMLElement).closest('.fi')) return; const { r, c } = hit(e); if (r === s.ar && c === s.ac && !app.editing) app.startEdit('cell'); }}
        onContextMenu={(e) => {
          e.preventDefault();
          const since = performance.now() - touchAt.current;
          if (since < 450) return; // a double tap, not a long press
          const { r, c } = hit(e);
          if (r < s.r1 || r > s.r2 || c < s.c1 || c > s.c2) app.select(r, c);
          onMenu(e.clientX, e.clientY);
        }}
      >
        <div className="canvas" style={{ width: totalW, height: totalH, backgroundSize: `100% ${ROW_H}px` }}>
          {vlines}
          {cells}
          {multi && <div className="sel" style={rect(s.r1, s.c1, s.r2, s.c2)} />}
          {clip && <div className="clip" style={rect(clip.r1, clip.c1, clip.r2, clip.c2)} />}
          {refBoxes.map((b, i) => <div key={i} className="refbox" style={{ ...rect(b.r1, b.c1, b.r2, b.c2), borderColor: b.color, background: b.color + '14' }} />)}
          {fillPrev && <div className="fillprev" style={rect(fillPrev.r1, fillPrev.c1, fillPrev.r2, fillPrev.c2)} />}
          {!editingHere && <div className={'active' + (ed ? ' dim' : '')} style={active} />}
          {!ed && <div className="fillh" style={{ left: colX[s.c2 + 1] - 4, top: (s.r2 + 1) * ROW_H - 4 }} onPointerDown={onFillDown} title="Drag to fill" />}
          {editingHere && (
            <FormulaInput app={app} source="cell" className="celled" ariaLabel={'Edit cell ' + rangeLabel({ r1: ed.r, c1: ed.c, r2: ed.r, c2: ed.c })}
              style={{ left: colX[ed.c] - 1, top: ed.r * ROW_H - 1, height: ROW_H + 2, minWidth: colX[ed.c + 1] - colX[ed.c] + 2 }}
              autoWidth={colX[ed.c + 1] - colX[ed.c] + 2} />
          )}
          {errTip && (
            <div className="err-tip" style={{ left: active.left + active.width + 4, top: active.top }} role="status">
              <b>Error</b>
              <span>{errTip.message || errTip.code}</span>
            </div>
          )}
          {guide !== null && <div className="guide" style={{ left: guide }} />}
        </div>
      </div>
    </div>
  );
}
