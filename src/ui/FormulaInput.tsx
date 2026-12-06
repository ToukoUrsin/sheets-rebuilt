// The text box used both in the cell and in the formula bar: coloured references, function list, argument hint.
import { useLayoutEffect, useMemo, useRef, useState, KeyboardEvent, CSSProperties, ReactElement } from 'react';
import type { App } from '../state/app';
import { rawToText } from '../state/app';
import { FN_HELP } from '../engine/fnhelp';
import { findRefs, suggest, callAtCaret } from './formulaText';

let measureCtx: CanvasRenderingContext2D | null = null;
export function textWidth(text: string, font = '13px Inter, system-ui, sans-serif') {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function Highlighted({ text }: { text: string }) {
  const refs = findRefs(text);
  if (!refs.length) return <>{text}</>;
  const parts: ReactElement[] = [];
  let at = 0;
  refs.forEach((r, i) => {
    if (r.start > at) parts.push(<span key={'t' + i}>{text.slice(at, r.start)}</span>);
    parts.push(<span key={'r' + i} style={{ color: r.color }}>{text.slice(r.start, r.end)}</span>);
    at = r.end;
  });
  if (at < text.length) parts.push(<span key="end">{text.slice(at)}</span>);
  return <>{parts}</>;
}

export function FormulaInput({ app, source, style, className, autoWidth, ariaLabel }: { app: App; source: 'cell' | 'bar'; style?: CSSProperties; className?: string; autoWidth?: number; ariaLabel: string }) {
  const ed = app.editing;
  // which input owns the keyboard: the cell editor, or the bar when the edited cell's sheet is not shown
  const owner = ed ? (ed.source === 'cell' && app.sheet !== ed.sheet ? 'bar' : ed.source) : '';
  const value = ed ? ed.text : rawToText(app.raw(app.sel.ar, app.sel.ac));
  const inputRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(value.length);
  const [pick, setPick] = useState(0);
  const [closed, setClosed] = useState<string | null>(null);

  // register so the grid can place the caret after point-mode inserts
  useLayoutEffect(() => {
    if (source !== owner) return;
    const el = inputRef.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    if (app.pendingCaret !== null) {
      el.setSelectionRange(app.pendingCaret, app.pendingCaret);
      setCaret(app.pendingCaret);
      app.caret = app.pendingCaret;
      app.pendingCaret = null;
    }
  });

  const isFormula = value.startsWith('=');
  const active = !!ed && document.activeElement === inputRef.current;
  const sug = useMemo(() => (ed && isFormula ? suggest(value, caret) : null), [ed, isFormula, value, caret]);
  const sugOpen = !!sug && sug.items.length > 0 && closed !== value && owner === source;
  const call = ed && isFormula && !sugOpen && owner === source ? callAtCaret(value, caret) : null;

  const sync = () => {
    const el = inputRef.current;
    if (!el) return;
    setCaret(el.selectionStart ?? el.value.length);
    app.caret = el.selectionStart ?? el.value.length;
    if (mirrorRef.current) mirrorRef.current.scrollLeft = el.scrollLeft;
  };

  const accept = (name: string) => {
    if (!sug) return;
    const before = value.slice(0, sug.start) + name + '(';
    const rest = value.slice(caret).replace(/^[A-Za-z0-9.]*\(?/, '');
    app.pendingCaret = before.length;
    app.updateEdit(before + rest);
    setPick(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (!app.editing) {
      if (e.key === 'Escape') { app.focusGrid(); return; }
      if (e.key === 'Enter') { e.preventDefault(); app.focusGrid(); return; }
      return;
    }
    if (sugOpen && sug) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPick((p) => (p + 1) % sug.items.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p - 1 + sug.items.length) % sug.items.length); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && sug.items[pick] !== value.slice(sug.start, caret).toUpperCase())) {
        e.preventDefault(); accept(sug.items[Math.min(pick, sug.items.length - 1)]); return;
      }
      if (e.key === 'Escape') { e.preventDefault(); setClosed(value); return; }
    }
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter') { e.preventDefault(); app.commitEdit(e.shiftKey ? -1 : 1, 0); app.focusGrid(); return; }
    if (e.key === 'Tab') { e.preventDefault(); app.commitEdit(0, e.shiftKey ? -1 : 1); app.focusGrid(); return; }
    if (e.key === 'Escape') { e.preventDefault(); app.cancelEdit(); app.focusGrid(); return; }
    if (mod && (e.key === 'z' || e.key === 'Z') && value === rawToText(app.raw(app.editing.r, app.editing.c, app.editing.sheet))) { e.preventDefault(); app.cancelEdit(); app.undo(); app.focusGrid(); return; }
    if (source === 'cell' && app.editing.fresh && !isFormula && e.key.startsWith('Arrow') && !e.shiftKey) {
      e.preventDefault();
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key as 'ArrowUp'] as [number, number];
      app.commitEdit();
      app.move(d[0], d[1], false, false);
      app.focusGrid();
    }
  };

  const width = autoWidth !== undefined ? Math.max(autoWidth, Math.min(600, textWidth(value) + 18)) : undefined;
  const caretX = sug ? Math.min(textWidth(value.slice(0, sug.start)), (width ?? 300) - 40) : 0;
  const help = call ? FN_HELP[call.name] : null;

  return (
    <div className={'fi ' + (className || '')} style={{ ...style, width: width ?? style?.width }}>
      {isFormula && <div className="fi-mirror" ref={mirrorRef} aria-hidden="true"><Highlighted text={value} /></div>}
      <input
        ref={inputRef}
        className={'fi-input' + (isFormula ? ' fi-clear' : '')}
        value={value}
        aria-label={ariaLabel}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        onFocus={() => { if (!app.editing && source === 'bar') app.startEdit('bar'); }}
        onChange={(e) => {
          const t = e.target.value;
          if (!app.editing) app.startEdit(source, t); else app.updateEdit(t);
          setCaret(e.target.selectionStart ?? t.length);
          app.caret = e.target.selectionStart ?? t.length;
          setPick(0);
        }}
        onKeyDown={onKeyDown}
        onSelect={sync}
        onScroll={sync}
        onKeyUp={sync}
        onClick={sync}
      />
      {sugOpen && sug && active && (
        <ul className="fi-pop" role="listbox" style={{ left: caretX }}>
          {sug.items.map((n, i) => (
            <li key={n} role="option" aria-selected={i === pick} className={i === pick ? 'on' : ''} onPointerDown={(e) => { e.preventDefault(); accept(n); }}>
              <b>{n}</b><span>{FN_HELP[n]?.[1]}</span>
            </li>
          ))}
          <li className="fi-hint">Tab to insert</li>
        </ul>
      )}
      {help && active && call && (
        <div className="fi-pop fi-sig" role="tooltip">
          <code>{help[0].split(/(\(|,\s*|\))/).reduce<{ parts: ReactElement[]; arg: number }>((acc, part, i) => {
            if (part === '(' || part === ')' || /^,\s*$/.test(part)) { if (/^,/.test(part)) acc.arg++; acc.parts.push(<span key={i}>{part}</span>); }
            else acc.parts.push(<span key={i} className={acc.arg === call.arg && i > 0 ? 'cur' : ''}>{part}</span>);
            return acc;
          }, { parts: [], arg: 0 }).parts}</code>
          <span>{help[1]}</span>
        </div>
      )}
    </div>
  );
}
