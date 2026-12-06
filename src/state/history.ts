// Undo/redo as reversible patches. Every user action becomes one Entry.
import type { Raw } from '../engine/workbook';
import type { Style } from '../engine/format';
import type { SavedSheet } from './doc';

export type Patch =
  | { k: 'cells'; sheet: number; items: [row: number, col: number, before: Raw | null, after: Raw | null][] }
  | { k: 'styles'; sheet: number; items: [key: number, before: Style | undefined, after: Style | undefined][] }
  | { k: 'width'; sheet: number; col: number; before: number | undefined; after: number | undefined }
  | { k: 'sheetAdd'; id: number; name: string; index: number }
  | { k: 'sheetDelete'; data: SavedSheet; index: number }
  | { k: 'sheetRename'; id: number; before: string; after: string }
  | { k: 'title'; before: string; after: string };

export interface Sel { r1: number; c1: number; r2: number; c2: number; ar: number; ac: number }

export interface Entry {
  label: string;
  patches: Patch[];
  sheetBefore: number;
  sheetAfter: number;
  selBefore: Sel;
  selAfter: Sel;
}

export class History {
  undoStack: Entry[] = [];
  redoStack: Entry[] = [];
  limit = 500;

  push(e: Entry) {
    if (!e.patches.length) return;
    this.undoStack.push(e);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
}
