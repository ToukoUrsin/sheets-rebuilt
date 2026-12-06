// Everything around the grid: title bar, toolbar, formula bar, sheet tabs, status bar, menus and dialogs.
import { useEffect, useRef, useState, ReactNode } from 'react';
import {
  Undo2, Redo2, Bold, Italic, Strikethrough, AlignLeft, AlignCenter, AlignRight, Percent, DollarSign,
  Plus, ChevronDown, Keyboard, MoreVertical, RotateCcw, BookOpen, Gauge, Code2, Baseline, PaintBucket, Eraser, X, Cloud, CloudOff, Loader2,
} from 'lucide-react';
import type { App } from '../state/app';
import { rangeLabel } from '../state/app';
import { FormulaInput } from './FormulaInput';
import type { Fmt } from '../engine/format';
import { keyRow, keyCol, colToName, MAX_COLS, MAX_ROWS } from '../engine/address';

export const REPO_URL = 'https://github.com/ToukoUrsin/sheets-rebuilt';

const keep = (e: { preventDefault: () => void }) => e.preventDefault(); // keep focus where it is

function Btn({ label, onClick, on, children, disabled }: { label: string; onClick: () => void; on?: boolean; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className={'tb' + (on ? ' on' : '')} aria-label={label} title={label} aria-pressed={on} disabled={disabled} onMouseDown={keep} onClick={onClick}>
      {children}
    </button>
  );
}

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('pointerdown', h); document.removeEventListener('keydown', k); };
  }, [open, close]);
  return ref;
}

const PALETTE = ['#000000', '#434343', '#999999', '#d1242f', '#bc4c00', '#bf8700', '#1a7f37', '#0a7e8c', '#1f6feb', '#8250df', '#bf3989', '#ffffff'];
const FILLS = ['#fde2e1', '#ffe8cc', '#fff7d6', '#dafbe1', '#d3f3f6', '#ddf4ff', '#eee6ff', '#ffe5f2', '#eef3f1', '#f2f2f2'];

function ColorMenu({ app, kind }: { app: App; kind: 'color' | 'fill' }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const cur = app.style(app.sel.ar, app.sel.ac)?.[kind];
  const set = (v: string | undefined) => { if (app.editing) app.commitEdit(); app.setStyle({ [kind]: v }, kind === 'color' ? 'Text colour' : 'Fill colour'); setOpen(false); app.focusGrid(); };
  return (
    <div className="pop-wrap" ref={ref}>
      <Btn label={kind === 'color' ? 'Text colour' : 'Fill colour'} onClick={() => setOpen(!open)}>
        {kind === 'color' ? <Baseline size={17} /> : <PaintBucket size={16} />}
        <span className="swatch-bar" style={{ background: cur || (kind === 'color' ? '#000' : 'transparent') }} />
      </Btn>
      {open && (
        <div className="menu palette" role="menu">
          <button type="button" className="reset" onMouseDown={keep} onClick={() => set(undefined)}>Reset</button>
          <div className="swatches">
            {(kind === 'color' ? PALETTE : FILLS).map((c) => (
              <button type="button" key={c} aria-label={c} title={c} className={'sw' + (cur === c ? ' on' : '')} style={{ background: c }} onMouseDown={keep} onClick={() => set(c)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const FORMATS: [Fmt, string, string][] = [
  ['auto', 'Automatic', ''],
  ['number', 'Number', '1,000.12'],
  ['integer', 'Whole number', '1,000'],
  ['percent', 'Percent', '10.12%'],
  ['currency', 'Currency', '$1,000.12'],
  ['text', 'Plain text', ''],
];

export function Toolbar({ app }: { app: App }) {
  const st = app.style(app.sel.ar, app.sel.ac) || {};
  const run = (f: () => void) => () => { if (app.editing) app.commitEdit(); f(); app.focusGrid(); };
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Btn label="Undo (Ctrl+Z)" onClick={run(() => app.undo())} disabled={!app.history.canUndo()}><Undo2 size={17} /></Btn>
      <Btn label="Redo (Ctrl+Y)" onClick={run(() => app.redo())} disabled={!app.history.canRedo()}><Redo2 size={17} /></Btn>
      <span className="sep" />
      <Btn label="Format as currency" onClick={run(() => app.setStyle({ fmt: 'currency', dec: undefined }, 'Currency format'))} on={st.fmt === 'currency'}><DollarSign size={16} /></Btn>
      <Btn label="Format as percent" onClick={run(() => app.setStyle({ fmt: 'percent', dec: undefined }, 'Percent format'))} on={st.fmt === 'percent'}><Percent size={16} /></Btn>
      <Btn label="Fewer decimal places" onClick={run(() => app.bumpDecimals(-1))}><span className="txt">.0</span></Btn>
      <Btn label="More decimal places" onClick={run(() => app.bumpDecimals(1))}><span className="txt">.00</span></Btn>
      <label className="fmt-select" title="Number format">
        <span className="vh">Number format</span>
        <select value={st.fmt || 'auto'} onChange={(e) => { if (app.editing) app.commitEdit(); app.setStyle({ fmt: e.target.value as Fmt, dec: undefined }, 'Number format'); app.focusGrid(); }}>
          {FORMATS.map(([v, l, ex]) => <option key={v} value={v}>{l}{ex ? '  ' + ex : ''}</option>)}
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </label>
      <span className="sep" />
      <Btn label="Bold (Ctrl+B)" onClick={run(() => app.toggle('b', 'Bold'))} on={!!st.b}><Bold size={16} /></Btn>
      <Btn label="Italic (Ctrl+I)" onClick={run(() => app.toggle('i', 'Italic'))} on={!!st.i}><Italic size={16} /></Btn>
      <Btn label="Strikethrough (Alt+Shift+5)" onClick={run(() => app.toggle('s', 'Strikethrough'))} on={!!st.s}><Strikethrough size={16} /></Btn>
      <ColorMenu app={app} kind="color" />
      <ColorMenu app={app} kind="fill" />
      <span className="sep" />
      <Btn label="Align left" onClick={run(() => app.setStyle({ align: st.align === 'left' ? undefined : 'left' }, 'Align left'))} on={st.align === 'left'}><AlignLeft size={16} /></Btn>
      <Btn label="Align centre" onClick={run(() => app.setStyle({ align: st.align === 'center' ? undefined : 'center' }, 'Align centre'))} on={st.align === 'center'}><AlignCenter size={16} /></Btn>
      <Btn label="Align right" onClick={run(() => app.setStyle({ align: st.align === 'right' ? undefined : 'right' }, 'Align right'))} on={st.align === 'right'}><AlignRight size={16} /></Btn>
      <Btn label="Clear formatting" onClick={run(() => app.setStyle(() => ({ b: undefined, i: undefined, s: undefined, align: undefined, fmt: undefined, dec: undefined, color: undefined, fill: undefined }), 'Clear formatting'))}><Eraser size={16} /></Btn>
      <span className="sep" />
      <Btn label="Keyboard shortcuts (Ctrl+/)" onClick={() => { app.dialog = 'shortcuts'; app.emit(); }}><Keyboard size={17} /></Btn>
    </div>
  );
}

export function FormulaBar({ app }: { app: App }) {
  const [box, setBox] = useState<string | null>(null);
  const label = rangeLabel(app.sel);
  return (
    <div className="fbar">
      <input
        className="namebox"
        aria-label="Name box: type a cell or range to go there"
        value={box ?? label}
        spellCheck={false}
        onFocus={(e) => { setBox(label); requestAnimationFrame(() => e.target.select()); }}
        onChange={(e) => setBox(e.target.value)}
        onBlur={() => setBox(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (app.editing) app.commitEdit();
            if (!app.goTo(box ?? '')) {
              const t = (box ?? '').trim();
              app.notify(/^(?:.*!)?\$?[A-Za-z]{1,3}\$?[0-9]+(?::\$?[A-Za-z]{1,3}\$?[0-9]+)?$/.test(t) && !t.includes('!')
                ? '"' + t + '" is outside this sheet, which has columns A to ' + colToName(MAX_COLS - 1) + ' and ' + MAX_ROWS.toLocaleString('en-US') + ' rows.'
                : '"' + t + '" is not a cell or range like B7 or A1:C10.');
            }
            setBox(null);
            app.focusGrid();
          } else if (e.key === 'Escape') { setBox(null); app.focusGrid(); }
        }}
      />
      <span className="fx" aria-hidden="true">fx</span>
      <FormulaInput app={app} source="bar" className="barinput" ariaLabel={'Contents of ' + label} />
    </div>
  );
}

export function SheetTabs({ app }: { app: App }) {
  const [menu, setMenuId] = useState<number | null>(null);
  const [menuAt, setMenuAt] = useState({ x: 0, y: 0 });
  // The tab list scrolls sideways, so its menu is placed in viewport coordinates instead of inside it (it would be clipped).
  const setMenu = (id: number | null, el?: Element | null, x?: number) => {
    if (id !== null && el) { const r = el.getBoundingClientRect(); setMenuAt({ x: Math.min(x ?? r.left, window.innerWidth - 200), y: r.top }); }
    setMenuId(id);
  };
  const [renaming, setRenaming] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState('');
  const ref = useOutside(menu !== null, () => setMenu(null));
  const wb = app.doc.wb;
  const finish = (ok: boolean) => {
    if (renaming === null) return;
    if (ok) {
      const e = app.renameSheet(renaming, draft);
      if (e) { setErr(e); return; }
    }
    setErr('');
    setRenaming(null);
    app.focusGrid();
  };
  const startRename = (id: number) => { setDraft(wb.sheet(id)!.name); setRenaming(id); setMenu(null); setErr(''); };
  return (
    <div className="tabs" ref={ref}>
      <button type="button" className="tb" aria-label="Add sheet" title="Add sheet" onMouseDown={keep} onClick={() => { if (app.editing) app.commitEdit(); app.addSheet(); app.focusGrid(); }}><Plus size={17} /></button>
      <div className="tablist" role="tablist">
        {wb.sheets.map((s) => (
          <div key={s.id} className={'tab' + (s.id === app.sheet ? ' on' : '')} role="tab" aria-selected={s.id === app.sheet}
            onPointerDown={(e) => { if (renaming === s.id) return; e.preventDefault(); if (s.id !== app.sheet) app.switchSheet(s.id); if (!app.editing) app.focusGrid(); }}
            onDoubleClick={() => startRename(s.id)}
            onContextMenu={(e) => { e.preventDefault(); setMenu(s.id, e.currentTarget, e.clientX); }}>
            {renaming === s.id ? (
              <input autoFocus className="tabedit" value={draft} aria-label="Sheet name" onChange={(e) => { setDraft(e.target.value); setErr(''); }}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); }}
                onBlur={() => finish(true)} />
            ) : <span>{s.name}</span>}
            {s.id === app.sheet && renaming !== s.id && (
              <button type="button" className="tabmenu" aria-label={'Options for ' + s.name} onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); setMenu(menu === s.id ? null : s.id, e.currentTarget.closest('.tab')); }}><ChevronDown size={14} /></button>
            )}
          </div>
        ))}
      </div>
      {menu !== null && wb.sheet(menu) && (
        <div className="menu up" role="menu" style={{ position: 'fixed', left: menuAt.x, top: 'auto', bottom: window.innerHeight - menuAt.y + 4 }}>
          <button type="button" role="menuitem" onClick={() => startRename(menu)}>Rename</button>
          <button type="button" role="menuitem" disabled={wb.sheets.length < 2} title={wb.sheets.length < 2 ? 'A spreadsheet keeps at least one sheet' : undefined} onClick={() => { const id = menu; setMenu(null); app.deleteSheet(id); app.focusGrid(); }}>Delete</button>
        </div>
      )}
      {err && <div className="tab-err" role="alert">{err}</div>}
    </div>
  );
}

export function StatusBar({ app }: { app: App }) {
  const s = app.sel;
  let sum = 0, count = 0, nums = 0;
  const sh = app.doc.wb.sheet(app.sheet);
  if (sh && (s.r1 !== s.r2 || s.c1 !== s.c2)) {
    const area = (s.r2 - s.r1 + 1) * (s.c2 - s.c1 + 1);
    const visit = (r: number, c: number) => {
      const v = app.doc.wb.value(app.sheet, r, c);
      if (v === null || v === '') return;
      count++;
      if (typeof v === 'number') { sum += v; nums++; }
    };
    if (area > sh.cells.size) { for (const k of sh.cells.keys()) { const r = keyRow(k), c = keyCol(k); if (r >= s.r1 && r <= s.r2 && c >= s.c1 && c <= s.c2) visit(r, c); } }
    else for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) visit(r, c);
  }
  const f = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
  const rc = app.recalc;
  return (
    <div className="status" aria-live="polite">
      <span className="recalc" title="Measured in your browser on the last change: only the cells that depend on it were recalculated.">
        {app.recalcKind === 'open' ? 'Opened: ' + rc.recomputed.toLocaleString('en-US') + ' formulas calculated in' : 'Last change: ' + rc.recomputed.toLocaleString('en-US') + ' cell' + (rc.recomputed === 1 ? '' : 's') + ' recalculated in'} {rc.ms < 1 ? rc.ms.toFixed(2) : rc.ms.toFixed(1)} ms{rc.cycles ? ' · ' + rc.cycles + ' in a loop' : ''}
      </span>
      {count > 0 && (
        <span className="agg">
          {nums > 0 && <>Sum: <b>{f(sum)}</b> · Average: <b>{f(sum / nums)}</b> · </>}Count: <b>{count.toLocaleString('en-US')}</b>
        </span>
      )}
    </div>
  );
}

export function SaveBadge({ app }: { app: App }) {
  if (app.save === 'error') return <span className="save bad" title={app.saveError}><CloudOff size={15} /> Not saved</span>;
  if (app.save === 'saving' && app.otherTabChanged) return <span className="save bad" title="Another tab saved newer changes. Choose a copy in the banner."><CloudOff size={15} /> Saving paused</span>;
  if (app.save === 'saving') return <span className="save"><Loader2 size={15} className="spin" /> Saving…</span>;
  if (app.save === 'saved') return <span className="save" title="Saved in this browser (IndexedDB). Nothing is sent to a server."><Cloud size={15} /> Saved in this browser</span>;
  return <span className="save" title="Real CO2 data from Our World in Data. Edits are saved in this browser only."><Cloud size={15} /> OWID CO2 data</span>;
}

export function MainMenu({ app }: { app: App }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  return (
    <div className="pop-wrap" ref={ref}>
      <button type="button" className="tb" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}><MoreVertical size={18} /></button>
      {open && (
        <div className="menu right" role="menu">
          <a role="menuitem" href="/dossier"><BookOpen size={15} /> How it is built (dossier)</a>
          <a role="menuitem" href="/bench"><Gauge size={15} /> Run the recalculation benchmark</a>
          <a role="menuitem" href={REPO_URL} target="_blank" rel="noreferrer"><Code2 size={15} /> Source code</a>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); app.dialog = 'shortcuts'; app.emit(); }}><Keyboard size={15} /> Keyboard shortcuts</button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); if (confirm('Throw away your changes and load the original sample data?')) app.resetDemo(); }}><RotateCcw size={15} /> Reset sample data</button>
        </div>
      )}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Arrow keys', 'Move'], ['Shift + arrows', 'Extend the selection'], ['Ctrl + arrows', 'Jump to the edge of the data'],
  ['Enter / F2', 'Edit the cell'], ['Enter / Tab (while editing)', 'Save and move down / right'], ['Esc', 'Cancel the edit'],
  ['Delete', 'Clear the selection'], ['Ctrl + C / X / V', 'Copy, cut, paste (formulas shift)'], ['Ctrl + D', 'Fill down'],
  ['Ctrl + Z / Ctrl + Y', 'Undo / redo'], ['Ctrl + A', 'Select all'], ['Ctrl + B / I', 'Bold / italic'],
  ['Ctrl + Shift + 1 / 4 / 5', 'Number / currency / percent'], ['Alt + Shift + 5', 'Strikethrough'],
  ['Ctrl + Home / End', 'First / last cell with data'], ['Page Up / Down', 'One screen up / down'],
  ['Click a cell while typing =', 'Insert its reference'], ['Tab in the function list', 'Insert the function'],
];

export function Dialogs({ app }: { app: App }) {
  const close = () => { app.dialog = null; app.emit(); app.focusGrid(); };
  const ref = useOutside(app.dialog !== null, close);
  if (app.dialog !== 'shortcuts') return null;
  return (
    <div className="scrim">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="sc-title" ref={ref}>
        <div className="dlg-head"><h2 id="sc-title">Keyboard shortcuts</h2><button type="button" className="tb" aria-label="Close" onClick={close} autoFocus><X size={18} /></button></div>
        <dl className="shortcuts">{SHORTCUTS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p className="muted">On a Mac, Cmd works wherever Ctrl is listed.</p>
      </div>
    </div>
  );
}

export function ContextMenu({ app, at, close }: { app: App; at: { x: number; y: number }; close: () => void }) {
  const ref = useOutside(true, close);
  const act = (f: () => void) => () => { close(); f(); app.focusGrid(); };
  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      app.paste(t);
    } catch {
      app.notify('The browser blocked reading the clipboard here. Use Ctrl+V (Cmd+V) to paste.');
    }
  };
  const copy = async (cut: boolean) => {
    const t = app.copyText(cut);
    try { await navigator.clipboard.writeText(t); } catch { /* the in-app clipboard still works for pasting here */ }
  };
  const x = Math.min(at.x, window.innerWidth - 220), y = Math.min(at.y, window.innerHeight - 230);
  return (
    <div className="menu ctx" role="menu" ref={ref} style={{ left: x, top: y }}>
      <button type="button" role="menuitem" onClick={act(() => copy(true))}>Cut<kbd>Ctrl+X</kbd></button>
      <button type="button" role="menuitem" onClick={act(() => copy(false))}>Copy<kbd>Ctrl+C</kbd></button>
      <button type="button" role="menuitem" onClick={act(pasteFromClipboard)}>Paste<kbd>Ctrl+V</kbd></button>
      <hr />
      <button type="button" role="menuitem" onClick={act(() => app.fillDown())}>Fill down<kbd>Ctrl+D</kbd></button>
      <button type="button" role="menuitem" onClick={act(() => app.clearSelection())}>Delete values<kbd>Del</kbd></button>
    </div>
  );
}
