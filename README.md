# Slides, rebuilt (and Sheets, rebuilt)

A clean-room presentation editor, written from scratch for the haX.baby Clone Hackathon with Google Slides as the reference product, linked to a clean-room spreadsheet with its own formula engine. **Clone Hackathon build · not affiliated with Google.**

- **Live deck editor:** https://hk-clone-hackathon-hax-ba.fly.dev (opens on the Round 1 dossier, which was written in this editor and exported from it)
- Spreadsheet: https://hk-clone-hackathon-hax-ba.fly.dev/sheets (5,668 rows of real CO2 data)
- Benchmark in your browser: https://hk-clone-hackathon-hax-ba.fly.dev/bench
- Walkthrough video (no sound): https://hk-clone-hackathon-hax-ba.fly.dev/walkthrough.mp4

Built by Touko Ursin with AI agents (Claude). Every number below and in the deck comes from [numbers.json](numbers.json) on this commit.

## Try it in one minute

1. Open the live link. You are looking at the dossier. Double-click any text and type: your first edit makes your own copy (the URL changes to `/d/<id>`; the original stays as it is).
2. Go to slide 9. The chart reads `Compare!A3:C29` and the table `Compare!A25:D29` from the spreadsheet. Open `/sheets`, type another country in `Compare!B2`, come back: both say the sheet changed. Press **Update**, then **Ctrl+Z** to put the old values back.
3. Press **X** to explode the slide into its layers, **Ctrl+Enter** to present, **Export PDF** to print the deck to a PDF with real text.

## The numbers

| What | Result |
|---|---|
| Hostile-edit suite (Playwright, real keys) | 26 cases in each of Chromium 156, WebKit 27, Firefox 157; 76/76 runs pass (the real-IME case runs in Chromium only, so 26 + 25 + 25) |
| PDF export vs screen | 1,990 of 2,007 words within 1 px of where the editor draws them, matched word for word with pdftotext; 2 read differently (a lone comma after a bold run), the other 15 off by at most 5.2 px (the worst is a colour emoji) |
| Linked chart and table | 0 wrong values out of 1,854 (1,404 chart bars, 450 table cells) after 30 random edits typed into the Sheets UI, each checked against the raw CO2 file |
| Formula engine vs LibreOffice | 111/111 held-out cases match |
| Incremental recalculation | 162 of 17,220 formulas in 6.47 ms median (95% CI 6.39–6.64), against 112.1 ms for all: 17.3× faster; 0 mismatches over 40 edits |
| Unit and engine tests (Vitest) | 201 pass, 0 fail |

Timings measured on 4 cores (AMD EPYC), Node v22.23.4.

The hostile-edit cases: IME composition (synthetic composition events everywhere, plus the real Chromium IME through CDP), rich HTML paste with a script tag and an image with onerror (must not run), a 10,000-character paste, a paste over the 100,000-character limit (in a box and onto the slide), a box growing to fit a long paste (checked against what is drawn), a wrapped paragraph followed by Enter (paragraphs must not overlap), a paste onto the slide making a box sized to its text, a rectangle drawn by dragging, Back after the first edit returning to the original, Esc closing the shortcuts dialog, emoji ZWJ sequences and flags, Hebrew and Arabic paragraphs, delete across bold and italic runs, select all then type, bold at a collapsed caret, Enter and Backspace joins, arrow up and down between lines, word jump and word delete, undo across slides, copy keeping marks, an empty new text box disappearing, click to place the caret and drag to select, and reload persistence. Any page error or console error fails the case. Firefox runs in a remote container (tests/e2e/ffrun.sh).

### Reproduce

```sh
npm ci
npm run dev                                   # http://localhost:5173
npx vite build --outDir webout
python3 tests/e2e/hostile.py webout chromium tests/out/hostile-chromium.json   # also: webkit, firefox
python3 tests/e2e/linked.py webout 30 tests/out/linked.json
python3 tests/e2e/pdf.py webout dossier.pdf tests/out/pdf.json
npm run numbers                               # all unit tests, the benchmark, then rewrites numbers.json
```

## Architecture

```
src/slides/   text.ts       flat text model: one string + one mark per character, grapheme and word movement
                            (Intl.Segmenter), splice, toggle marks, HTML paste reader (inert, narrow schema)
              store.ts      DeckStore: deck, selection, caret, undo (JSON snapshots, typing merged by word),
                            fork on first edit, IndexedDB saving, linked-object refresh and Update
              SlideView.tsx the one renderer: editor, filmstrip, present, explode and print all use it
              Stage.tsx     pointer and keyboard grammar: move/resize with smart guides, marquee, caret and
                            selection drawn from DOM ranges, hidden textarea for keys, IME and clipboard
              SlidesApp.tsx title bar, menus, toolbar, filmstrip, dialogs, present, explode, print pages
              linked.ts     reads a sheet range through the spreadsheet's own engine into a chart or table
              dossier.ts    the Round 1 dossier, as a deck
src/engine/   parser, dependency graph with incremental recalculation, 37 functions (shared with Slides)
src/state/    the spreadsheet controller, undo as reversible patches, IndexedDB
src/ui/       the spreadsheet: virtualised grid, formula input, chrome
```

Text editing does not use contentEditable. The text box is drawn from the model; a hidden textarea receives typing, IME composition, paste and the phone keyboard, and every edit is a splice on one string. That is why the same keys give the same document in Chromium, WebKit and Firefox.

## What is real, synthetic or simulated

- **Real:** the CO2 data (Our World in Data, values unchanged), the editor, the engine, every measurement.
- **Synthetic:** the benchmark edits and the linked-chart edits are seeded random changes; the hostile inputs are hand-written.
- **Simulated:** nothing. There is no server: both apps run and save in your browser.

## Limits

Slides: no images, no tables you type into (linked tables only), no lists or line spacing, no grouping or rotation, no comments, no real-time collaboration or sharing. Decks live in the browser that made them. Sheets: no row and column insert, dates, sorting, merged cells or charts inside the sheet.

## AI disclosure

Built by Touko Ursin with AI coding agents (Claude, by Anthropic, through Claude Code). Touko set the brief, the quality bar and the hackathon process the agents work to; the agents designed and wrote the code, tests and the dossier deck; separate agents wrote the formula oracle cases without seeing the engine, and fresh agents judged each round. No template or UI kit. No code, style, icon, font or asset of the reference product was copied or scraped.

## Credits and licence

- Data: Our World in Data, CO2 and Greenhouse Gas Emissions (https://github.com/owid/co2-data), CC BY 4.0.
- Fonts in public/fonts: Inter (SIL Open Font License 1.1), DejaVu Sans Mono (Bitstream Vera / DejaVu licence), converted to woff2 unchanged in outline. See public/fonts/LICENSES.md.
- Icons: Lucide (ISC). Libraries: React, Vite, Vitest (MIT), Playwright (Apache 2.0) for the browser tests.
- Google Slides and Google Sheets are trademarks of Google LLC. This project is not affiliated with or endorsed by Google.
- Code: MIT, see [LICENSE](LICENSE). Round 1 form text: [SUBMISSION.md](SUBMISSION.md).
