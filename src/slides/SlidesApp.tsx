import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import {
  Undo2, Redo2, Type, Square, Circle, BarChart3, Table2, Bold, Italic, Underline, AlignLeft, AlignCenter, AlignRight,
  Play, FileDown, Layers, Copy, Minus, Plus, Palette, PaintBucket, RefreshCw, Keyboard, ChevronDown, Cloud, CloudOff, Check,
} from 'lucide-react';
import { store, DeckStore, ORIGINAL } from './store';
import { Stage } from './Stage';
import { SlideView } from './SlideView';
import { W, H, SWATCHES, El, uid, clone, text } from './model';
import { B, I, U, hasMark, toFlat, plainText, plainFlat } from './text';
import { sheetsDoc } from './linked';
import './slides.css';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl+';

function useStore(s: DeckStore) { useSyncExternalStore(s.subscribe, s.getVersion); return s; }

// ---------- menus ----------
type Item = { label: string; keys?: string; run: () => void; off?: boolean } | 'sep';
function Menu({ label, items, open, setOpen }: { label: string; items: Item[]; open: string | null; setOpen: (v: string | null) => void }) {
  const on = open === label;
  const btn = useRef<HTMLButtonElement>(null);
  // fixed to the button's rect, so the sideways-scrolling menu bar on a phone cannot clip it
  const r = on && btn.current ? btn.current.getBoundingClientRect() : null;
  const pos = r ? { position: 'fixed' as const, top: r.bottom, left: Math.max(4, Math.min(r.left, innerWidth - 254)), maxHeight: innerHeight - r.bottom - 8, overflowY: 'auto' as const } : undefined;
  return (
    <div className="smenu">
      <button ref={btn} type="button" className={'smenu-btn' + (on ? ' on' : '')} aria-haspopup="menu" aria-expanded={on}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(on ? null : label)} onMouseEnter={() => open && setOpen(label)}>{label}</button>
      {on && (
        <div className="smenu-pop" role="menu" style={pos}>
          {items.map((it, i) => it === 'sep' ? <div key={i} className="smenu-sep" /> : (
            <button key={i} type="button" role="menuitem" disabled={it.off} onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(null); it.run(); }}>
              <span>{it.label}</span>{it.keys && <kbd>{it.keys}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Swatch({ icon, label, value, pick }: { icon: React.ReactNode; label: string; value?: string; pick: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!open) return; const c = () => setOpen(false); setTimeout(() => addEventListener('mousedown', c, { once: true })); return () => removeEventListener('mousedown', c); }, [open]);
  return (
    <div className="swatch">
      <button type="button" className="stb" title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}>
        {icon}<span className="sw-bar" style={{ background: value || 'transparent' }} />
      </button>
      {open && (
        <div className="sw-pop" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          {SWATCHES.map((c) => <button key={c} type="button" aria-label={c} title={c} style={{ background: c }} className={c === value ? 'on' : ''} onClick={() => { pick(c); setOpen(false); }} />)}
          <button type="button" className="none" aria-label="None" title="None" onClick={() => { pick(''); setOpen(false); }}>∅</button>
        </div>
      )}
    </div>
  );
}

function Toolbar({ s }: { s: DeckStore }) {
  const one = s.editing ? s.el(s.editing.id) : s.selected[0];
  const textish = one && one.type !== 'chart';
  const f = s.editing ? s.flat() : one ? toFlat(one.paras) : null;
  const [a, b] = s.editing ? s.range() : [0, f ? f.s.length : 0];
  const on = (bit: number) => (f ? (s.editing && s.editing.a === s.editing.f && s.editing.pending !== null ? !!(s.editing.pending & bit) : hasMark(f, a, b, bit)) : false);
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const stale = s.staleCount();
  const T = (p: { t: string; icon: React.ReactNode; run: () => void; off?: boolean; pressed?: boolean }) => (
    <button type="button" className={'stb' + (p.pressed ? ' on' : '')} title={p.t} aria-label={p.t} aria-pressed={p.pressed} disabled={p.off} onMouseDown={keep} onClick={p.run}>{p.icon}</button>
  );
  return (
    <div className="stoolbar" role="toolbar" aria-label="Formatting">
      {T({ t: 'Undo (' + MOD + 'Z)', icon: <Undo2 size={17} />, run: () => s.undo(), off: !s.canUndo() })}
      {T({ t: 'Redo (' + MOD + 'Y)', icon: <Redo2 size={17} />, run: () => s.redo(), off: !s.canRedo() })}
      <span className="tsep" />
      {T({ t: 'Text box (click or drag on the slide)', icon: <Type size={17} />, run: () => { s.drawTool = s.drawTool === 'text' ? null : 'text'; s.emit(); }, pressed: s.drawTool === 'text' })}
      {T({ t: 'Rectangle (drag on the slide)', icon: <Square size={17} />, run: () => { s.drawTool = s.drawTool === 'rect' ? null : 'rect'; s.emit(); }, pressed: s.drawTool === 'rect' })}
      {T({ t: 'Ellipse (drag on the slide)', icon: <Circle size={17} />, run: () => { s.drawTool = s.drawTool === 'ellipse' ? null : 'ellipse'; s.emit(); }, pressed: s.drawTool === 'ellipse' })}
      {T({ t: 'Chart from Sheets', icon: <BarChart3 size={17} />, run: () => { s.dialog = 'link'; s.emit(); } })}
      <span className="tsep" />
      {T({ t: 'Bold (' + MOD + 'B)', icon: <Bold size={17} />, run: () => s.toggle(B, 'Bold'), off: !textish, pressed: on(B) })}
      {T({ t: 'Italic (' + MOD + 'I)', icon: <Italic size={17} />, run: () => s.toggle(I, 'Italic'), off: !textish, pressed: on(I) })}
      {T({ t: 'Underline (' + MOD + 'U)', icon: <Underline size={17} />, run: () => s.toggle(U, 'Underline'), off: !textish, pressed: on(U) })}
      <div className="size" aria-label="Font size">
        {T({ t: 'Smaller text', icon: <Minus size={15} />, run: () => one && s.set({ size: Math.max(6, one.size - (one.size > 24 ? 4 : 2)) }, 'Font size'), off: !one })}
        <span className="size-v">{one ? one.size : '–'}</span>
        {T({ t: 'Bigger text', icon: <Plus size={15} />, run: () => one && s.set({ size: Math.min(200, one.size + (one.size >= 24 ? 4 : 2)) }, 'Font size'), off: !one })}
      </div>
      <Swatch icon={<Palette size={16} />} label="Text colour" value={one?.color} pick={(c) => s.set({ color: c || '#1f2328' }, 'Text colour')} />
      <Swatch icon={<PaintBucket size={16} />} label="Fill colour" value={one ? one.fill : s.slide.bg} pick={(c) => (one ? s.set({ fill: c }, 'Fill colour') : s.setBg(c || '#ffffff'))} />
      {T({ t: 'Align left', icon: <AlignLeft size={17} />, run: () => s.set({ align: 'left' }, 'Align'), off: !textish, pressed: one?.align === 'left' })}
      {T({ t: 'Align centre', icon: <AlignCenter size={17} />, run: () => s.set({ align: 'center' }, 'Align'), off: !textish, pressed: one?.align === 'center' })}
      {T({ t: 'Align right', icon: <AlignRight size={17} />, run: () => s.set({ align: 'right' }, 'Align'), off: !textish, pressed: one?.align === 'right' })}
      {stale > 0 && <button type="button" className="stale-btn" onMouseDown={keep} onClick={() => s.updateLinked()}><RefreshCw size={15} /> Update {stale} linked {stale === 1 ? 'object' : 'objects'}</button>}
      <span className="tgrow" />
      {T({ t: 'Explode the slide into layers (X)', icon: <Layers size={17} />, run: () => { s.stopEdit(); s.explode = true; s.emit(); } })}
    </div>
  );
}

function Filmstrip({ s }: { s: DeckStore }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('.thumb.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [s.cur]);
  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); mod ? s.moveSlide(s.cur, s.cur + 1) : s.go(s.cur + 1); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); mod ? s.moveSlide(s.cur, s.cur - 1) : s.go(s.cur - 1); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); s.delSlide(); }
    else if (e.key === 'Enter') { e.preventDefault(); s.addSlide(); }
    else return; // everything else (undo, redo, present...) goes on to the global keys
    e.stopPropagation();
  };
  return (
    <nav className="filmstrip" ref={ref} tabIndex={0} aria-label="Slides" onKeyDown={onKey}>
      {s.deck.slides.map((sl, i) => (
        <div key={sl.id} className={'thumb' + (i === s.cur ? ' on' : '')} role="button" aria-label={'Slide ' + (i + 1)} aria-current={i === s.cur}
          onMouseDown={(e) => { e.preventDefault(); s.go(i); (e.currentTarget.parentElement as HTMLElement).focus(); }}>
          <span className="n">{i + 1}</span>
          <div className="tbox"><SlideView slide={sl} className="mini" /></div>
        </div>
      ))}
      <button type="button" className="add-slide" onClick={() => s.addSlide()}><Plus size={16} /> New slide</button>
    </nav>
  );
}

function LinkDialog({ s }: { s: DeckStore }) {
  const [names, setNames] = useState<string[]>([]);
  const [kind, setKind] = useState<'chart' | 'table'>('chart');
  const [sheet, setSheet] = useState('Compare');
  const [range, setRange] = useState('A3:C29');
  const [header, setHeader] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { sheetsDoc(true).then((d) => setNames(d.wb.sheets.map((x) => x.name))).catch((e) => setErr(e.message)); }, []);
  // checked as you type, so a typo shows next to the field before Insert
  const bad = /^\s*[A-Za-z]{1,3}[1-9]\d*\s*:\s*[A-Za-z]{1,3}[1-9]\d*\s*$/.test(range) ? '' : range.trim() ? 'A range is two corners, like A3:C29.' : 'Type the range to show, like A3:C29.';
  const badH = kind === 'table' && header.trim() && !/^\s*[A-Za-z]{1,3}[1-9]\d*\s*$/.test(header) ? 'The header row is one cell, like A3.' : '';
  const go = async () => { if (bad || badH) return; setErr(''); const e = await s.insertLinked(kind, { sheet, range: range.trim(), ...(kind === 'table' && header.trim() ? { header: header.trim() } : {}) }); if (e) setErr(e); };
  return (
    <div className="dlg-back" onMouseDown={() => { s.dialog = null; s.emit(); }}>
      <div className="dlg" role="dialog" aria-modal="true" aria-labelledby="ld-h" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { s.dialog = null; s.emit(); } e.stopPropagation(); }}>
        <h2 id="ld-h">Insert from Sheets, rebuilt</h2>
        <p className="muted">The object stays linked to the spreadsheet in this browser. When the sheet changes, the slide shows Update.</p>
        <div className="seg" role="radiogroup" aria-label="Kind">
          <button type="button" role="radio" aria-checked={kind === 'chart'} className={kind === 'chart' ? 'on' : ''} onClick={() => { setKind('chart'); setRange('A3:C29'); }}><BarChart3 size={15} /> Chart</button>
          <button type="button" role="radio" aria-checked={kind === 'table'} className={kind === 'table' ? 'on' : ''} onClick={() => { setKind('table'); setRange('A24:D29'); setHeader('A3'); }}><Table2 size={15} /> Table</button>
        </div>
        <label>Sheet<select value={sheet} onChange={(e) => setSheet(e.target.value)}>{(names.length ? names : [sheet]).map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>Range<input value={range} onChange={(e) => { setRange(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') void go(); }} placeholder="A3:C29" autoFocus spellCheck={false} aria-invalid={!!bad} aria-describedby="ld-rerr" /></label>
        {bad && <p className="err field-err" id="ld-rerr">{bad}</p>}
        {kind === 'table' && <label>Header row (optional)<input value={header} onChange={(e) => { setHeader(e.target.value); setErr(''); }} placeholder="A3" spellCheck={false} aria-invalid={!!badH} /></label>}
        {badH && <p className="err field-err">{badH}</p>}
        <p className="hint">{kind === 'chart' ? 'First row: series names. First column: labels. Up to 60 rows and 6 value columns.' : 'Up to 20 rows and 8 columns.'}</p>
        {err && <p className="err" role="alert">{err}</p>}
        <div className="dlg-act"><button type="button" className="ghost" onClick={() => { s.dialog = null; s.emit(); }}>Cancel</button><button type="button" className="primary" onClick={go} disabled={!!(bad || badH)}>Insert</button></div>
      </div>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Edit text in a box', 'Double-click, or Enter'], ['Stop editing', 'Esc'], ['Bold / italic / underline', MOD + 'B / I / U'], ['Undo / redo', MOD + 'Z / ' + MOD + 'Y'],
  ['Select all', MOD + 'A'], ['Duplicate', MOD + 'D'], ['Delete', 'Delete'], ['Nudge (1 px with Shift)', 'Arrow keys'], ['Move without snapping', 'Hold Alt while dragging'],
  ['Keep aspect ratio', 'Shift while resizing a corner'], ['Next / previous object', 'Tab / Shift+Tab'], ['Bring forward / send backward', MOD + '↑ / ' + MOD + '↓'],
  ['New slide', MOD + 'M'], ['Next / previous slide', 'Page Down / Page Up'], ['Move slide (filmstrip focused)', MOD + '↑ / ' + MOD + '↓'],
  ['Present', MOD + 'Enter'], ['Explode the slide into layers', 'X'], ['Export PDF', MOD + 'P'], ['This list', MOD + '/'],
];

function Dialogs({ s }: { s: DeckStore }) {
  const close = () => { s.dialog = null; s.emit(); };
  if (s.dialog === 'link') return <LinkDialog s={s} />;
  if (s.dialog === 'shortcuts') return (
    <div className="dlg-back" onMouseDown={close}>
      <div className="dlg wide" role="dialog" aria-modal="true" aria-labelledby="sc-h" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') close(); e.stopPropagation(); }}>
        <h2 id="sc-h"><Keyboard size={18} /> Keyboard shortcuts</h2>
        <dl className="keys">{SHORTCUTS.map(([a, b]) => <div key={a}><dt>{a}</dt><dd><kbd>{b}</kbd></dd></div>)}</dl>
        <div className="dlg-act"><button type="button" className="primary" autoFocus onClick={close}>Close</button></div>
      </div>
    </div>
  );
  if (s.dialog === 'open') return (
    <div className="dlg-back" onMouseDown={close}>
      <div className="dlg" role="dialog" aria-modal="true" aria-labelledby="op-h" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') close(); e.stopPropagation(); }}>
        <h2 id="op-h">Your presentations in this browser</h2>
        <ul className="decklist">
          <li><a href="/">The dossier (original, read-only)</a></li>
          {s.decks.map((d) => <li key={d.id}><a href={'/d/' + d.id}>{d.deck.title}</a> <span className="muted">{d.deck.slides.length} slides · {new Date(d.savedAt).toLocaleString()}</span></li>)}
        </ul>
        <div className="dlg-act"><button type="button" className="primary" autoFocus onClick={close}>Close</button></div>
      </div>
    </div>
  );
  return null;
}

// ---------- present, explode, print ----------
function Present({ s }: { s: DeckStore }) {
  const i = s.present!;
  const [vw, setVw] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const r = () => setVw({ w: innerWidth, h: innerHeight });
    const k = (e: KeyboardEvent) => {
      const n = s.deck.slides.length;
      if (e.key === 'Escape') { s.present = null; s.go(i); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
      else if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter', 'n'].includes(e.key)) { s.present = Math.min(n - 1, i + 1); s.emit(); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(e.key)) { s.present = Math.max(0, i - 1); s.emit(); }
      else if (e.key === 'Home') { s.present = 0; s.emit(); }
      else if (e.key === 'End') { s.present = n - 1; s.emit(); }
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    const fs = () => { if (!document.fullscreenElement && s.present !== null && sawFs.current) { s.present = null; s.emit(); } if (document.fullscreenElement) sawFs.current = true; };
    addEventListener('resize', r); addEventListener('keydown', k, true); document.addEventListener('fullscreenchange', fs);
    return () => { removeEventListener('resize', r); removeEventListener('keydown', k, true); document.removeEventListener('fullscreenchange', fs); };
  }, [s, i]);
  const sawFs = useRef(false);
  const k = Math.min(vw.w / W, vw.h / H);
  return (
    <div className="present" role="dialog" aria-label={'Presenting slide ' + (i + 1)} onClick={(e) => { if ((e.target as HTMLElement).closest('a,button')) return; s.present = Math.min(s.deck.slides.length - 1, i + 1); s.emit(); }}>
      <div style={{ width: W * k, height: H * k }}>
        <SlideView slide={s.deck.slides[i]} links style={{ transform: 'scale(' + k + ')', transformOrigin: '0 0' }} />
      </div>
      <div className="present-label">Clone Hackathon build · not affiliated with Google</div>
      <div className="present-bar">
        <button type="button" onClick={() => { s.present = Math.max(0, i - 1); s.emit(); }} aria-label="Previous slide">‹</button>
        <span>{i + 1} / {s.deck.slides.length}</span>
        <button type="button" onClick={() => { s.present = Math.min(s.deck.slides.length - 1, i + 1); s.emit(); }} aria-label="Next slide">›</button>
        <button type="button" onClick={() => { s.present = null; s.go(i); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }}>Exit (Esc)</button>
      </div>
    </div>
  );
}

function Explode({ s }: { s: DeckStore }) {
  const [open, setOpen] = useState(false);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  useEffect(() => { const t = requestAnimationFrame(() => setOpen(true)); return () => cancelAnimationFrame(t); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key.toLowerCase() === 'x') { e.preventDefault(); e.stopPropagation(); s.explode = false; s.emit(); } };
    addEventListener('keydown', k, true); return () => removeEventListener('keydown', k, true);
  }, [s]);
  const sl = s.slide;
  const isText = (e: El) => e.type === 'text';
  const layers = useMemo(() => {
    const blank = (e: El): El => ({ ...e, paras: [[{ t: '' }]] });
    const textOnly = (e: El): El => ({ ...e, type: 'text', fill: undefined, stroke: undefined });
    const shapes = sl.els.filter((e) => e.type === 'rect' || e.type === 'ellipse');
    const data = sl.els.filter((e) => e.type === 'chart' || e.type === 'table');
    const texts = sl.els.filter((e) => isText(e) || ((e.type === 'rect' || e.type === 'ellipse') && plainText(e.paras).trim()));
    return [
      { name: 'Background', note: sl.bg, slide: { ...sl, els: [] } },
      { name: 'Shapes', note: shapes.length + ' (fill, stroke, radius)', slide: { ...sl, bg: 'transparent', els: shapes.map(blank) } },
      { name: 'Linked data', note: data.length ? data.length + ' from the Sheets engine' : 'none on this slide', slide: { ...sl, bg: 'transparent', els: data } },
      { name: 'Text runs', note: texts.reduce((n, e) => n + e.paras.reduce((m, p) => m + p.length, 0), 0) + ' runs in ' + texts.length + ' boxes', slide: { ...sl, bg: 'transparent', els: texts.map(textOnly) } },
    ];
  }, [sl]);
  const sel = sl.els.slice().sort((a, b) => b.w * b.h - a.w * a.h)[Math.min(1, sl.els.length - 1)];
  const k = Math.min((innerWidth * 0.55) / W, (innerHeight * 0.55) / H);
  return (
    <div className="explode" role="dialog" aria-label="Slide layers" onMouseMove={(e) => setTilt({ x: (e.clientX / innerWidth - 0.5) * 16, y: (e.clientY / innerHeight - 0.5) * 10 })} onClick={() => { s.explode = false; s.emit(); }}>
      <div className="ex-head"><b>Slide {s.cur + 1}, layer by layer</b><span>The same renderer draws every layer. X or Esc to close.</span><span className="ex-clone">Clone Hackathon build · not affiliated with Google</span></div>
      <div className="ex-scene">
        <div className="ex-rig" style={{ width: W, height: H, transform: 'translate(-50%, -50%) scale(' + k + ')' + (open ? ' rotateX(' + (55 - tilt.y) + 'deg) rotateZ(' + (-32 + tilt.x) + 'deg) translateZ(-180px)' : '') }}>
          {[...layers, { name: 'Editor overlay', note: 'selection, handles, smart guides', slide: null }].map((L, i) => (
            <div key={L.name} className="ex-layer" style={{ transform: open ? 'translateZ(' + i * 95 + 'px)' : 'none', transitionDelay: i * 40 + 'ms' }}>
              {L.slide ? <SlideView slide={L.slide} className={i ? 'clear' : ''} /> : (
                <div className="ex-ui">
                  {sel && <div className="selbox" style={{ left: sel.x, top: sel.y, width: sel.w, height: sel.h }} />}
                  {sel && HANDLES8(sel)}
                  <div className="sguide v" style={{ left: W / 2, width: 1 }} />
                  <div className="sguide h" style={{ top: H / 2, height: 1 }} />
                </div>
              )}
              <div className="ex-label" style={{ opacity: open ? 1 : 0 }}><b>{L.name}</b> {L.note}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
function HANDLES8(e: El) {
  return [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]].map(([fx, fy], i) => <div key={i} className="handle" style={{ left: e.x + fx * e.w, top: e.y + fy * e.h, transform: 'translate(-50%,-50%)' }} />);
}

function PrintPages({ s }: { s: DeckStore }) {
  return <div className="print-root" aria-hidden="true">{s.deck.slides.map((sl) => <div key={sl.id} className="print-page"><SlideView slide={sl} links /></div>)}</div>;
}

function SaveBadge({ s }: { s: DeckStore }) {
  if (s.isOriginal) return <span className="badge orig">Original · your first edit makes your own copy</span>;
  if (s.save === 'error') return <span className="badge err"><CloudOff size={13} /> Not saved</span>;
  if (s.save === 'saving' || s.hasUnsaved()) return <span className="badge"><Cloud size={13} /> Saving…</span>;
  return <span className="badge ok"><Check size={13} /> Saved in this browser</span>;
}

// ---------- the app ----------
export function SlidesApp() {
  const s = useStore(store);
  const [menu, setMenu] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const clip = useRef<{ els: El[]; marker: string } | null>(null);

  useEffect(() => {
    s.init(location.pathname.replace(/\/+$/, ''), location.hash);
    const unload = (e: BeforeUnloadEvent) => { if (s.hasUnsaved()) { s.flush(); e.preventDefault(); } };
    const hide = () => { if (s.hasUnsaved()) s.flush(); };
    const vis = () => { if (document.visibilityState === 'hidden') hide(); else s.refreshLinks(true); };
    const focus = () => s.refreshLinks(true);
    const before = () => { flushSync(() => s.stopEdit()); document.title = s.deck.title; };
    addEventListener('beforeunload', unload); addEventListener('pagehide', hide); document.addEventListener('visibilitychange', vis);
    addEventListener('focus', focus); addEventListener('beforeprint', before);
    return () => { removeEventListener('beforeunload', unload); removeEventListener('pagehide', hide); document.removeEventListener('visibilitychange', vis); removeEventListener('focus', focus); removeEventListener('beforeprint', before); };
  }, [s]);

  useEffect(() => { document.title = s.deck.title + ' · Slides, rebuilt'; }, [s.deck.title]);
  useEffect(() => { if (!menu) return; const c = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.smenu')) setMenu(null); }; addEventListener('mousedown', c); return () => removeEventListener('mousedown', c); }, [menu]);

  const printing = useRef(0);
  const exportPdf = () => {
    if (performance.now() - printing.current < 1500) return; // one click, one print dialog
    printing.current = performance.now();
    s.stopEdit(); document.title = s.deck.title; setTimeout(() => { window.print(); document.title = s.deck.title + ' · Slides, rebuilt'; }, 30);
  };
  const present = (from = s.cur) => { s.stopEdit(); s.present = from; s.emit(); const el = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); };

  // keyboard outside text editing
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (s.present !== null || s.explode || s.dialog || s.editing) return;
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select,[contenteditable="true"]')) return;
      const mod = e.ctrlKey || e.metaKey, key = e.key, low = key.toLowerCase();
      const step = e.shiftKey ? 1 : 8;
      let ok = true;
      if (mod && low === 'z') e.shiftKey ? s.redo() : s.undo();
      else if (mod && low === 'y') s.redo();
      else if (mod && low === 'd') s.duplicate();
      else if (mod && low === 'a') s.select(s.slide.els.map((x) => x.id));
      else if (mod && low === 'm') s.addSlide();
      else if (mod && key === 'Enter') present();
      else if (mod && low === 'p') exportPdf();
      else if (mod && key === '/') { s.dialog = 'shortcuts'; s.emit(); }
      else if (mod && low === 'b') s.toggle(B, 'Bold');
      else if (mod && low === 'i') s.toggle(I, 'Italic');
      else if (mod && low === 'u') s.toggle(U, 'Underline');
      else if (mod && key === 'ArrowUp') s.order(e.shiftKey ? 'front' : 1);
      else if (mod && key === 'ArrowDown') s.order(e.shiftKey ? 'back' : -1);
      else if (key.startsWith('Arrow') && s.sel.size && !mod) s.nudge(key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0, key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0);
      else if ((key === 'Delete' || key === 'Backspace') && s.sel.size) s.remove();
      else if (key === 'Enter' && s.drawTool) { const dt = s.drawTool; s.drawTool = null; if (dt === 'text') s.addText(); else s.addShape(dt); }
      else if (key === 'Enter' && s.sel.size === 1 && s.selected[0].type !== 'chart' && s.selected[0].type !== 'table') s.startEdit([...s.sel][0]);
      else if (key === 'Escape') { if (s.drawTool) { s.drawTool = null; s.emit(); } else s.select([]); setMenu(null); }
      else if (key === 'Tab' && s.sel.size && (t === document.body || !!t.closest('.stage'))) { const a = s.slide.els; if (!a.length) return; const i = s.sel.size === 1 ? a.findIndex((x) => s.sel.has(x.id)) : -1; s.select([a[(i + (e.shiftKey ? -1 : 1) + a.length + (i < 0 && e.shiftKey ? 1 : 0)) % a.length].id]); }
      else if (key === 'PageDown') s.go(s.cur + 1);
      else if (key === 'PageUp') s.go(s.cur - 1);
      else if (key.length === 1 && !mod && !e.altKey && s.sel.size === 1 && s.selected[0].type === 'text') { s.startEdit(s.selected[0].id); s.type(key); }
      else if (low === 'x' && !mod && !e.altKey) { s.explode = true; s.emit(); }
      else if (key === 'F5') present(e.shiftKey ? s.cur : 0);
      else ok = false;
      if (ok) e.preventDefault();
    };
    // objects on the clipboard: text for other apps, the objects themselves for this tab
    const copy = (e: ClipboardEvent) => {
      if (s.editing || !s.sel.size || (e.target as HTMLElement).closest?.('input,textarea,select')) return;
      const els = clone(s.selected), marker = els.map((x) => plainText(x.paras)).join('\n').trim() || '[' + els.length + ' slide objects]';
      clip.current = { els, marker };
      e.clipboardData?.setData('text/plain', marker); e.preventDefault();
      if (e.type === 'cut') s.remove();
    };
    const paste = (e: ClipboardEvent) => {
      if (s.editing || s.dialog || (e.target as HTMLElement).closest?.('input,textarea:not(.ime),select')) return;
      const t = e.clipboardData?.getData('text/plain') ?? '';
      e.preventDefault();
      if (clip.current && (t === clip.current.marker || !t)) {
        const n = clip.current.els.map((x) => ({ ...clone(x), id: uid(), x: x.x + 16, y: x.y + 16 }));
        clip.current.els = n;
        s.change('Paste', (d) => d.slides[s.cur].els.push(...n)); s.select(n.map((x) => x.id));
      } else if (t.length > 100000) {
        s.say('A text box holds up to 100,000 characters; that paste has ' + t.length.toLocaleString('en-US') + '.');
      } else if (t.trim()) {
        const f = plainFlat(t, 0);
        const e2 = text(120, 120, 720, 48, [], { size: 18 });
        e2.paras = (f.s.split('\n').map((l) => [{ t: l }]));
        s.add(e2);
        // the new box grows to fit the pasted text, up to the bottom of the slide
        requestAnimationFrame(() => {
          const tx = document.querySelector<HTMLElement>('.stage .slide [data-id="' + e2.id + '"] .tx'); if (!tx) return;
          let need = 16; for (const c of Array.from(tx.children)) need += (c as HTMLElement).offsetHeight;
          s.fitHeight(e2.id, Math.ceil(need));
        });
      }
    };
    // Back and Forward between the original and a copy: save, then open what the address now names
    const pop = () => { void s.flush().finally(() => location.reload()); };
    addEventListener('popstate', pop);
    addEventListener('keydown', k); document.addEventListener('copy', copy); document.addEventListener('cut', copy); document.addEventListener('paste', paste);
    return () => { removeEventListener('popstate', pop); removeEventListener('keydown', k); document.removeEventListener('copy', copy); document.removeEventListener('cut', copy); document.removeEventListener('paste', paste); };
  }, [s]);

  if (s.mode === 'loading') return null;
  if (s.mode === 'missing') return (
    <div className="fatal" role="alert">
      <h1>This presentation is not in this browser</h1>
      <p>Copies are saved only in the browser that made them (IndexedDB). Open the original dossier, or make a new copy from it.</p>
      <a className="primary" href="/">Open the dossier</a>
      <p className="fatal-label">Clone Hackathon build · not affiliated with Google</p>
    </div>
  );

  const one = s.sel.size === 1;
  const menus: [string, Item[]][] = [
    ['File', [
      { label: 'New presentation', run: () => s.newDeck() },
      { label: 'Make a copy', run: () => s.makeCopy() },
      { label: 'Open…', run: () => s.openList() },
      'sep',
      { label: 'Export PDF', keys: MOD + 'P', run: exportPdf },
    ]],
    ['Edit', [
      { label: 'Undo', keys: MOD + 'Z', run: () => s.undo(), off: !s.canUndo() },
      { label: 'Redo', keys: MOD + 'Y', run: () => s.redo(), off: !s.canRedo() },
      'sep',
      { label: 'Duplicate', keys: MOD + 'D', run: () => s.duplicate(), off: !s.sel.size },
      { label: 'Delete', keys: 'Del', run: () => s.remove(), off: !s.sel.size },
      { label: 'Select all', keys: MOD + 'A', run: () => s.select(s.slide.els.map((x) => x.id)) },
    ]],
    ['Insert', [
      { label: 'Text box', run: () => { s.drawTool = 'text'; s.emit(); s.say('Click or drag on the slide to place the text box; Enter puts it in the middle.', 3000); } },
      { label: 'Rectangle', run: () => { s.drawTool = 'rect'; s.emit(); s.say('Drag on the slide to draw; click or press Enter for the default size.', 3000); } },
      { label: 'Ellipse', run: () => { s.drawTool = 'ellipse'; s.emit(); s.say('Drag on the slide to draw; click or press Enter for the default size.', 3000); } },
      'sep',
      { label: 'Chart or table from Sheets…', run: () => { s.dialog = 'link'; s.emit(); } },
      { label: 'Update linked objects', run: () => s.updateLinked(), off: !s.staleCount() },
    ]],
    ['Slide', [
      { label: 'New slide', keys: MOD + 'M', run: () => s.addSlide() },
      { label: 'Duplicate slide', run: () => s.dupSlide() },
      { label: 'Delete slide', run: () => s.delSlide(), off: s.deck.slides.length < 2 },
      'sep',
      { label: 'Move slide up', run: () => s.moveSlide(s.cur, s.cur - 1), off: s.cur === 0 },
      { label: 'Move slide down', run: () => s.moveSlide(s.cur, s.cur + 1), off: s.cur === s.deck.slides.length - 1 },
    ]],
    ['Arrange', [
      { label: 'Bring to front', keys: MOD + '⇧↑', run: () => s.order('front'), off: !one },
      { label: 'Bring forward', keys: MOD + '↑', run: () => s.order(1), off: !one },
      { label: 'Send backward', keys: MOD + '↓', run: () => s.order(-1), off: !one },
      { label: 'Send to back', keys: MOD + '⇧↓', run: () => s.order('back'), off: !one },
    ]],
    ['View', [
      { label: 'Present', keys: MOD + 'Enter', run: () => present() },
      { label: 'Present from the start', keys: 'F5', run: () => present(0) },
      { label: 'Explode the slide into layers', keys: 'X', run: () => { s.explode = true; s.emit(); } },
    ]],
    ['Help', [
      { label: 'Keyboard shortcuts', keys: MOD + '/', run: () => { s.dialog = 'shortcuts'; s.emit(); } },
      { label: 'Source code on GitHub', run: () => window.open('https://github.com/ToukoUrsin/sheets-rebuilt', '_blank', 'noopener') },
    ]],
  ];

  return (
    <div className="sapp">
      <header className="s-top">
        <div className="s-logo" aria-hidden="true"><span /></div>
        <div className="s-titles">
          <div className="s-row1">
            <input className="s-title" aria-label="Presentation name" value={title ?? s.deck.title}
              onFocus={() => setTitle(s.deck.title)} onChange={(e) => setTitle(e.target.value)}
              onBlur={() => { if (title !== null && title !== s.deck.title) s.setTitle(title); setTitle(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') setTitle(null); (e.target as HTMLInputElement).blur(); } }} />
            <SaveBadge s={s} />
          </div>
          <div className="menubar" role="menubar">{menus.map(([l, it]) => <Menu key={l} label={l} items={it} open={menu} setOpen={setMenu} />)}</div>
        </div>
        <div className="s-actions">
          <span className="s-clone">Clone Hackathon build · not affiliated with Google</span>
          <nav className="s-links"><a href="/sheets">Sheets</a><a href="/bench">Benchmark</a></nav>
          {s.isOriginal && <button type="button" className="ghost-btn" onClick={() => s.makeCopy()}><Copy size={15} /> Make a copy</button>}
          <button type="button" className="ghost-btn" onClick={exportPdf} title={'Export PDF (' + MOD + 'P)'} aria-label="Export PDF"><FileDown size={15} /> <span className="hide-s">Export PDF</span></button>
          <button type="button" className="present-btn" onClick={() => present()}><Play size={15} /> Present <ChevronDown size={0} /></button>
        </div>
      </header>
      <div className="mobile-label">Clone Hackathon build · not affiliated with Google</div>
      {s.otherTab && (
        <div className="s-banner" role="alert">This presentation was changed in another tab. Saving here is paused so neither version is lost.
          <button type="button" onClick={() => s.reloadFromStorage()}>Load the newer version</button>
          <button type="button" className="ghost" onClick={() => s.keepMine()}>Keep this one</button>
        </div>
      )}
      {s.save === 'error' && <div className="s-banner warn" role="alert">{s.saveError}</div>}
      {s.linkError && <div className="s-banner warn" role="alert">Linked charts cannot read the spreadsheet: {s.linkError}</div>}
      <Toolbar s={s} />
      <main className="s-body">
        <Filmstrip s={s} />
        <Stage s={s} />
      </main>
      <Dialogs s={s} />
      {s.present !== null && <Present s={s} />}
      {s.explode && <Explode s={s} />}
      {s.toast && <div className="s-toast" role="status" key={s.toast.id}>{s.toast.text}</div>}
      <PrintPages s={s} />
    </div>
  );
}

export { ORIGINAL };
