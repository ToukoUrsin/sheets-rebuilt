// The document: a workbook plus what only the interface needs (styles, column widths, title).
import { Workbook, Raw } from '../engine/workbook';
import type { Style } from '../engine/format';

export const DEFAULT_COL_W = 100;
export const ROW_H = 21;
export const HEADER_H = 24;
export const ROWHEAD_W = 46;

export interface SheetUi {
  styles: Map<number, Style>; // localKey -> style
  widths: Map<number, number>; // col -> px
}

export interface SavedSheet {
  id: number;
  name: string;
  cells: [number, Raw][];
  styles: [number, Style][];
  widths: [number, number][];
}
export interface SavedDoc {
  v: 1;
  title: string;
  active: number;
  sheets: SavedSheet[];
  savedAt: number;
}

export class Doc {
  wb = new Workbook();
  ui = new Map<number, SheetUi>();
  title = 'Untitled spreadsheet';

  sheetUi(id: number): SheetUi {
    let u = this.ui.get(id);
    if (!u) this.ui.set(id, (u = { styles: new Map(), widths: new Map() }));
    return u;
  }

  width(sheet: number, col: number): number {
    return this.ui.get(sheet)?.widths.get(col) ?? DEFAULT_COL_W;
  }

  serialize(active: number): SavedDoc {
    return {
      v: 1,
      title: this.title,
      active,
      savedAt: Date.now(),
      sheets: this.wb.sheets.map((s) => {
        const u = this.sheetUi(s.id);
        return {
          id: s.id,
          name: s.name,
          cells: [...s.cells].map(([k, c]) => [k, c.raw] as [number, Raw]),
          styles: [...u.styles],
          widths: [...u.widths],
        };
      }),
    };
  }

  static restore(d: SavedDoc): Doc {
    const doc = new Doc();
    doc.title = d.title;
    for (const s of d.sheets) doc.wb.restoreSheetQuiet(s.id, s.name, s.cells);
    doc.wb.recompile();
    for (const s of d.sheets) doc.ui.set(s.id, { styles: new Map(s.styles), widths: new Map(s.widths) });
    return doc;
  }
}
