# Round 1 submission text

Submitted by Touko Ursin (solo) to the haX.baby Clone Hackathon, Round 1. This file holds the exact text entered in the forms.

## Unstop: Idea submission

- Complete Idea: the dossier as a PDF, printed from https://hk-clone-hackathon-hax-ba.fly.dev/dossier
- GitHub: https://github.com/ToukoUrsin/sheets-rebuilt
- Deployed link: https://hk-clone-hackathon-hax-ba.fly.dev

## haX.baby workspace, Step 3

**Engineering focus:** Frontend systems: dense interactive UIs, state machines, local-first data, and measuring what I ship

**GitHub profile:** https://github.com/ToukoUrsin

**Portfolio link:** https://hk-clone-hackathon-hax-ba.fly.dev/dossier

**Idea / replication proposal title:** Sheets, rebuilt: a clean-room spreadsheet with its own incremental formula engine

**Flagship reference software studied:** Google Sheets (web): grid, formula bar and formula engine, sheets, undo, clipboard, fill handle, local saving

**Reference product URL:** https://workspace.google.com/products/sheets/

**Flagship repository:** https://github.com/ToukoUrsin/sheets-rebuilt

**Past shipped work**

1. **Sheets, rebuilt (this entry)** (live app): https://hk-clone-hackathon-hax-ba.fly.dev  
   What does this prove? I can rebuild a dense, keyboard-heavy product from scratch: own formula engine (37 functions, cycle detection, incremental recalculation 14.6x faster than a full pass), virtual grid, undo, clipboard, fill, local saving. 111/111 cases match LibreOffice.
2. **Fearless Forecast** (live app): https://hk-cloud9.fly.dev  
   What does this prove? Predicts the next ban or pick in a League of Legends Fearless series: 54.7% top-5 accuracy against 45.5% for the best simple ranking on 9,032 held-out 2026 actions. I ship a measured product end to end, data to deployed UI.
3. **SteadyBeat** (live app): https://hk-qnx.fly.dev  
   What does this prove? A four-bed ECG central station on QNX 8.0 that you can crash from a web page; the system restarts the part and no beat is lost. Systems and fault-handling work, not only UI.

### Visual system, design tokens & responsive plan (desktop → 390px)

Reference studied by using it and by screenshots at 1440 and 390 px; nothing scraped or copied. Geometry below was measured by eye from screenshots; the colours are my own neutral set, chosen to read like the reference, not sampled from it. All of it is hand-written CSS custom properties.

Layers: the screen is six bands: title bar (56 px: document name, save state, clone label, menu), toolbar (one 40 px pill, 30 px buttons), formula bar (30 px, name box 92 px, the same formula input as the cell), headers (move by transform, not re-render), cells (only those in view are in the DOM; text spills into empty neighbours), overlays (selection, coloured formula references, fill handle, cell editor, error tip, menus). Only the cell layer grows with data.

Tokens: --ink #1f2328 text, --muted #59636e, --line #e1e4e8 chrome borders, --grid #e6e8eb cell lines, --head #f6f8fa headers, --accent #1f6feb selection and focus, --tool #eef2f6 toolbar pill, error #b42318. Type: one system UI family; 13 px cells and inputs, 14 px menus, 11 px headers. Geometry: row 21 px, column 100 px, row header 46 px, column header 24 px. Radius 6/8/12 px (buttons/menus/dialogs), two shadow levels.

Motion: almost none, on purpose; a spreadsheet must feel instant. Only the marching border on a copied range and the saving spinner, both off under prefers-reduced-motion.

Responsive plan (desktop to 390 px): one layout, two rules. Above 720 px each band is one row. At 720 px and below the toolbar scrolls sideways instead of wrapping, top links fold into the menu, the status bar moves under the tabs, and the clone label wraps instead of being cut. Touch has its own grammar: tap selects, second tap edits, native momentum scroll, larger fill handle on coarse pointers. Both widths are live at https://hk-clone-hackathon-hax-ba.fly.dev and shown side by side in the dossier.

### Component tree, state persistence & keyboard shortcuts

SheetApp
- TitleBar: DocTitle, SaveBadge, CloneLabel, MainMenu
- Toolbar: Undo/Redo, NumberFormat, Bold/Italic/Strike, ColorMenu x2, Align, ClearFormat
- FormulaBar: NameBox, FormulaInput(source="bar")
- Grid: ColumnHeaders, RowHeaders (virtual), Body (scroll owner, keyboard and clipboard target) with Cells (virtual window), Selection, ClipboardAnts, RefBoxes, FillPreview, ActiveCell, FillHandle, ErrorTip, CellEditor = FormulaInput(source="cell")
- Footer: SheetTabs (rename, menu), StatusBar; ContextMenu, ShortcutsDialog, Toast

State: one App controller holds the workbook, selection, editing record {sheet,row,col,text,fresh}, point-mode reference, clipboard and history. React reads it through useSyncExternalStore (one version counter, no state library). Cell editor and formula bar are the same component bound to one record, so they never disagree. Every change is a command: a reversible patch (cells, styles, widths, sheet add/delete/rename, title) with the selection before and after; 500 undo steps, including sheet deletion.

Engine: Pratt parser, dependency graph with a reverse map and a per-column range index, Kahn ordering for recalculation, Tarjan for cycles, a shared SUMIF/COUNTIF hash index per pass.

Persistence: local-first IndexedDB with a versioned schema, saved 400 ms after the last change and when the tab is hidden. A second tab is told through BroadcastChannel, pauses its own saving and offers to load the newer copy. Blocked or full storage shows a banner and keeps working in memory. Round 2: the same command log maps onto a server or CRDT.

Keyboard (Cmd on Mac): arrows/Shift/Ctrl move, extend, jump to data edge; Enter or F2 edit, Esc cancel; Enter/Tab save and move (cycle inside a range); Ctrl+C/X/V with reference shift; Ctrl+D fill down; Ctrl+Z/Y; Ctrl+B/I, Alt+Shift+5; Ctrl+Shift+1/4/5 number, currency, percent; Ctrl+Home/End, PgUp/PgDn; Ctrl+/ lists all.

### Hardest workflow, edge cases & verification plan

Hardest workflow: keeping every number right after any sequence of edits, pastes, fills, renames, deletes and undos, while staying instant on 17,220 live formulas. Editing one value recalculates only its 162 dependents in 13.47 ms median, against 196.4 ms for recomputing everything (numbers.json).

Edge cases handled (each one tested):
- Loop (=B12 in B11, =B11 in B12): both show #REF! "Circular dependency detected."; breaking the loop recovers everything.
- =1/0, =NOPE(1), ="a"*2, =SQRT(-4): #DIV/0!, #NAME?, #VALUE!, #NUM!, each with a sentence saying why.
- 5,000 nested brackets: parses or fails with #ERROR! inside 2 s, never freezes.
- A chain of 20,000 formulas: no recursion; one edit recomputes exactly 19,999 cells.
- =Later!A1 before sheet Later exists: #REF! that resolves when the sheet is created. Renames rewrite every formula; deletes turn references into #REF! and undo restores them.
- Duplicate or invalid sheet names, deleting the last sheet: refused in place with the reason.
- Formatting or pasting 1,000,000 cells: capped at 200,000 with a message.
- Storage blocked or full: banner, editing continues. Two tabs: saving pauses, banner offers the newer copy.
- Unclosed brackets closed on save; pasted text with tabs and quotes split correctly.

Verification, all in the repository:
1. Outside oracle: a separate agent wrote 111 formula cases from the spec before the engine first ran; LibreOffice Calc computed the expected values. 111/111 match.
2. Incremental equals full: after each of 40 real edits every formula is compared with a from-scratch recomputation: 0 mismatches.
3. Fast path equals slow path: 300 random grids check the SUMIF index against a plain scan.
4. Hostile input tests with time limits. 175 tests pass. Anyone can rerun the comparison at https://hk-clone-hackathon-hax-ba.fly.dev/bench.

Finale plan: same method on the revealed product, with 30 hostile inputs, a keyboard-only run and a phone run in hours 56-66, every bug turned into a test.

**Primary stack for the 72-hour Finale:** React 19 + TypeScript + Vite, hand-written CSS with tokens, Vitest, IndexedDB; static deploy on Fly.io from hour 6; no UI kit or template

**AI tools plan & disclosure:** Solo entry, built with AI coding agents: Claude (Anthropic) through Claude Code. The agents wrote most of the code and tests under my direction; I chose the reference, the behaviours, the architecture and the checks, and reviewed the result. A separate agent wrote the held-out oracle cases without seeing the engine, so the tests could catch the builder. In the Finale I work the same way: two agent streams (engine/state and interface) with a fixed contract between them, every change deployed and checked on the live URL. No third-party templates or UI kits; open-source libraries are React, Vite, Vitest and Lucide icons. Disclosed in the README and dossier.
