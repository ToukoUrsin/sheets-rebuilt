# Sheets, rebuilt

A spreadsheet with its own formula engine, written from scratch for the haX.baby Clone Hackathon, with Google Sheets as the reference product. **Clone Hackathon build · not affiliated with Google.**

- Live: **https://hk-clone-hackathon-hax-ba.fly.dev** (opens on 5,668 rows of real CO2 data)
- Round 1 dossier: https://hk-clone-hackathon-hax-ba.fly.dev/dossier
- Benchmark in your browser: https://hk-clone-hackathon-hax-ba.fly.dev/bench
- Walkthrough video (no sound): https://hk-clone-hackathon-hax-ba.fly.dev/walkthrough.mp4

Built by Touko Ursin with AI agents (Claude).

## The number

Change one CO2 value in the sample workbook (17,220 formulas on 4 sheets) and the engine recalculates only what depends on it:

| | median | 95% CI | cells computed |
|---|---|---|---|
| Incremental recalculation | 13.47 ms | 12.19–14.11 ms | 162 |
| Recompute every formula | 196.4 ms | 187.7–205.2 ms | 17,220 |
| Speed-up | 14.6× | 13.7–16.2× | |

40 seeded edits after a warm-up; after every edit all formula values were compared with a full recomputation: 0 mismatches. Measured on 4 cores (AMD EPYC 7542 32-Core Processor), Node v22.23.4. Every figure here and on the site comes from [numbers.json](numbers.json).

Correctness: 111/111 held-out formula cases give the same result as LibreOffice Calc. The cases were written by a separate agent from the function spec before the engine first ran (see the git history); the expected values were computed by LibreOffice itself. 175 tests pass in total.

### Reproduce

```sh
npm ci
npm run numbers      # all tests, then the benchmark; rewrites numbers.json
npm run dev          # the app on http://localhost:5173
python3 tests/oracle/run_oracle.py   # optional: recompute the LibreOffice expected values (needs soffice + openpyxl)
```

## Architecture

```
src/engine/     parser.ts      Pratt parser: formula text -> AST, with error messages
                workbook.ts    cells, dependency graph (reverse map + per-column range index),
                               Kahn ordering, Tarjan cycle detection, SUMIF/COUNTIF hash index per pass
                functions.ts   37 functions; evaluate.ts, values.ts, format.ts, refs.ts (rename/shift rewriting)
src/state/      app.ts         one controller: selection, editing, point mode, commands, clipboard, fill, sheets
                history.ts     undo/redo as reversible patches (500 steps)
                persist.ts     IndexedDB (versioned), BroadcastChannel for a second tab
src/ui/         Grid.tsx       virtualised grid (only visible cells in the DOM), pointer and keyboard map, overlays
                FormulaInput   one input for cell and formula bar: coloured references, autocomplete, argument hint
                Chrome.tsx     toolbar, formula bar, sheet tabs, status bar, menus, shortcuts dialog
src/pages/      Dossier.tsx    the Round 1 dossier; Bench.tsx the in-browser benchmark
src/data/       seed.ts        builds the sample workbook from public/data/co2.json (data-src/build_dataset.py)
```

React reads the controller through `useSyncExternalStore`; nothing in the UI talks to storage directly. Each route is a lazy chunk behind a static HTML shell, so a cold start paints before any script runs. Deployed as static files behind nginx on Fly.io.

## What is real, synthetic or simulated

- **Real:** the CO2 data (Our World in Data, values unchanged), the engine and interface, and every timing (measured, not estimated).
- **Synthetic:** the benchmark edits are seeded random changes (±20%) to real CO2 values; the hostile inputs in `tests/engine.test.ts` are hand-written.
- **Simulated:** nothing. There is no server: the spreadsheet runs and saves in your browser.

## Limits

Not built yet: inserting or deleting rows and columns, dates and times, sorting and filters, charts, merged cells, frozen panes, row resizing, real-time collaboration, sharing and accounts, and functions beyond the 37 in the function list. Sheets beyond 65,536 rows or 1,024 columns are refused. Browser timings vary with the device.

## AI disclosure

Built by Touko Ursin with AI agents (Claude, by Anthropic, through Claude Code). The agents wrote most of the code and tests under his direction; a separate agent wrote the held-out oracle cases without seeing the engine. No third-party template or UI kit. No code, style, icon, font or asset of the reference product was copied; it was studied by using it.

## Credits and licence

- Data: Our World in Data, CO2 and Greenhouse Gas Emissions (https://github.com/owid/co2-data), CC BY 4.0.
- Icons: Lucide (ISC). Libraries: React, Vite, Vitest (MIT).
- Google Sheets is a trademark of Google LLC. This project is not affiliated with or endorsed by Google.
- Code: MIT, see [LICENSE](LICENSE). Round 1 submission text: [SUBMISSION.md](SUBMISSION.md).
