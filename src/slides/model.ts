// The deck document. Plain JSON, so undo is a snapshot and saving is one put().
import type { Paras } from './text';

export const W = 960, H = 540;
export type ElType = 'text' | 'rect' | 'ellipse' | 'chart' | 'table';
export interface Link { sheet: string; range: string; header?: string }
export interface ChartSnap { labels: string[]; series: { name: string; values: (number | null)[] }[]; at: number }
export interface TableSnap { head: string[]; rows: string[][]; at: number }
export interface El {
  id: string;
  type: ElType;
  x: number; y: number; w: number; h: number;
  fill?: string;
  stroke?: string;
  radius?: number;
  size: number;
  color: string;
  align: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
  mono?: boolean;
  href?: string;
  ph?: string; // grey hint shown in the editor while the box is empty (never in present or PDF)
  paras: Paras;
  link?: Link;
  chart?: ChartSnap;
  table?: TableSnap;
}
export interface Slide { id: string; bg: string; els: El[]; notes?: string }
export interface Deck { v: 1; title: string; slides: Slide[] }

export const uid = () => Math.random().toString(36).slice(2, 10);
export const para = (t: string, o: { b?: boolean; i?: boolean } = {}) => [{ t, ...o }];

export function text(x: number, y: number, w: number, h: number, paras: Paras, o: Partial<El> = {}): El {
  return { id: uid(), type: 'text', x, y, w, h, size: 18, color: '#1f2328', align: 'left', valign: 'top', paras, ...o };
}
export function shape(type: 'rect' | 'ellipse', x: number, y: number, w: number, h: number, fill: string, o: Partial<El> = {}): El {
  return { id: uid(), type, x, y, w, h, fill, size: 16, color: '#ffffff', align: 'center', valign: 'middle', paras: [[{ t: '' }]], ...o };
}

export const SWATCHES = ['#1f2328', '#59636e', '#ffffff', '#c2410c', '#e2a400', '#15803d', '#0e7490', '#1f6feb', '#7c3aed', '#be185d', '#f1f3f4', '#fff4cc'];

export function bbox(els: El[]) {
  if (!els.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...els.map((e) => e.x)), y = Math.min(...els.map((e) => e.y));
  return { x, y, w: Math.max(...els.map((e) => e.x + e.w)) - x, h: Math.max(...els.map((e) => e.y + e.h)) - y };
}

/** Lines other boxes and the slide offer to snap to. */
export function snapTargets(s: Slide, excl: Set<string>) {
  const xs = [0, W / 2, W], ys = [0, H / 2, H];
  for (const e of s.els) if (!excl.has(e.id)) { xs.push(e.x, e.x + e.w / 2, e.x + e.w); ys.push(e.y, e.y + e.h / 2, e.y + e.h); }
  return { xs, ys };
}

/** The closest pair of (moving line, target line) within thr, or null. */
export function bestSnap(mine: number[], tgt: number[], thr: number): { d: number; at: number } | null {
  let r: { d: number; at: number } | null = null;
  for (const m of mine) for (const t of tgt) { const d = t - m; if (Math.abs(d) <= thr && (!r || Math.abs(d) < Math.abs(r.d))) r = { d, at: t }; }
  return r;
}

/** Checks a value read from storage or a file before it becomes the deck. */
export function validDeck(d: unknown): d is Deck {
  const x = d as Deck;
  return !!x && x.v === 1 && Array.isArray(x.slides) && x.slides.length > 0 && x.slides.every((s) => s && Array.isArray(s.els));
}

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
