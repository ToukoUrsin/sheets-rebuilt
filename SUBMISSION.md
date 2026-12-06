# Round 1 submission text

Submitted by Touko Ursin (solo) to the haX.baby Clone Hackathon, Round 1. This file holds the exact text entered in the forms. Numbers come from numbers.json. Submitted 2026-12-06: Unstop Idea submission saved; haX.baby Round 1 reference CLN-R1-H3KY58 (registration CLN-J4CTT2).

## Unstop: Idea submission

- Complete Idea: the dossier PDF, made in the editor at https://hk-clone-hackathon-hax-ba.fly.dev and exported with its own Export PDF
- GitHub: https://github.com/ToukoUrsin/sheets-rebuilt
- Deployed link: https://hk-clone-hackathon-hax-ba.fly.dev

## haX.baby workspace, Step 3

**Engineering focus:** Frontend systems: editors, dense interactive UIs, state machines, local-first data, and measuring what ships

**GitHub profile:** https://github.com/ToukoUrsin

**Portfolio link:** https://hk-clone-hackathon-hax-ba.fly.dev

**Idea / replication proposal title:** Slides, rebuilt: a clean-room presentation editor whose dossier was made in itself, with a chart linked to my own sheet

**Flagship reference software studied:** Google Slides (web): filmstrip, canvas, text and shape boxes, smart guides, rich text with IME, undo, present, PDF export; Google Sheets for the linked chart

**Reference product URL:** https://workspace.google.com/products/slides/

**Flagship repository:** https://github.com/ToukoUrsin/sheets-rebuilt

**Past shipped work**

1. **Slides, rebuilt and Sheets, rebuilt (this entry)** (live app): https://hk-clone-hackathon-hax-ba.fly.dev  
   What does this prove? Presentation editor built from scratch, no contentEditable: 29 hostile-edit cases pass 85/85 runs in Chromium, WebKit and Firefox; its PDF export puts 2,000 of 2,017 words within 1 px of the screen; a chart linked to my own spreadsheet engine (111/111 match LibreOffice): 0 wrong of 1,854 values.
2. **Fearless Forecast** (live app): https://hk-cloud9.fly.dev  
   What does this prove? Predicts the next ban or pick in a League of Legends Fearless series: 54.7% top-5 accuracy against 45.5% for the best simple ranking on 9,032 held-out 2026 actions. I ship a measured product end to end, data to deployed UI.
3. **SteadyBeat** (live app): https://hk-qnx.fly.dev  
   What does this prove? A four-bed ECG central station on QNX 8.0 that you can crash from a web page; the system restarts the part and no beat is lost. Systems and fault-handling work, not only UI.

### Visual system, design tokens & responsive plan (desktop → 390px)

The reference was studied by using it; nothing scraped or copied. Colours, spacing and type are my own neutral set, written as hand-written CSS custom properties; no UI kit or template.

Layers: title bar (document name, menus, save state, clone label, Make a copy, Export PDF, Present), toolbar (one 40 px pill: undo/redo, insert text, rectangle, ellipse, linked chart, B/I/U, size, colour, fill, align, Update), filmstrip, stage (the slide fitted to the space, with an overlay layer for selection, eight handles, smart guides, caret and selection), and modal layers for present, explode and dialogs.

Tokens: ink #1f2328, muted #59636e, accent #c2410c, focus #1f6feb, tool #eef2f6, guide #e5208a. Type: Inter (OFL), bundled as TrueType in woff2 so the exported PDF embeds the same Latin glyphs on every machine (other scripts fall back to system fonts); UI 14, menus 14, title 18; slides 62 cover, 28 titles, 14 to 22 body. 4 px grid, 8 px card radius, two shadow levels.

Motion: caret blinks at 1.06 s, layers explode in 0.8 s; all of it stops under prefers-reduced-motion.

Responsive plan: 1440 → 900 → 390 px. Wide: filmstrip left, slide fitted to the space. Under 900: secondary links fold away and the clone label moves under the title bar. Under 700: the slide comes first at full width, the filmstrip becomes a grid of thumbnails under it, the toolbar and menus scroll sideways instead of wrapping, and double-tap edits text with the phone keyboard through the same hidden textarea.

### Component tree, state persistence & keyboard shortcuts

SlidesApp
- Title bar: logo, title input, menus (File, Edit, Insert, Slide, Arrange, View, Help), clone label, Make a copy, Export PDF, Present, SaveBadge
- Toolbar
- Filmstrip: thumbnails drawn by SlideView at 1/6 scale
- Stage: SlideView + overlay (selection, handles, guides, marquee, caret, selection rects, linked chips) + hidden textarea
- SlideView, the one renderer: ElView → TextBody, Chart (SVG), Table; also used by Present, Explode and the print pages
- Dialogs (link a chart or table, shortcuts, open), Present, Explode, PrintPages, Toast

State: one DeckStore holds the deck (plain JSON: slides → elements → paragraphs → runs), selection, the text caret and the undo stack; React reads it through useSyncExternalStore. Text is a flat model, one string plus one mark per character, so every edit is a splice and the caret is one number. Undo stores snapshots (300 steps); typing merges word by word and undo returns to the slide and caret where the change was made.

Persistence: IndexedDB, 400 ms after the last change and on page hide. The built-in dossier is read-only; the first edit forks it to /d/<id> and says so. If another tab saves the same deck, an idle tab loads the newer version and a tab with unsaved changes pauses saving and asks which version to keep. Storage full or blocked shows a banner and keeps the tab working. Linked charts keep a snapshot; when the sheet changes a badge on the object and a toolbar button offer Update, and undo puts the old values back.

Keyboard (Cmd on Mac): double-click or Enter edits text, Esc steps back one state; Ctrl+B/I/U; Ctrl+Z/Y for text and objects; Ctrl+D duplicate; Delete; Tab next object (once one is selected; otherwise Tab walks the menus and toolbar, with a 2 px focus ring); arrows nudge 8 px, Shift+arrows 1 px; Ctrl+↑/↓ order; Ctrl+M new slide; Ctrl+Enter present; X explode (typing on a selected text box edits it instead); Ctrl+P export; Ctrl+/ lists all. In text: Alt/Ctrl+arrows by word, Home/End by line, Shift extends.

### Hardest workflow, edge cases & verification plan

Hardest workflow: typing into a text box so that every browser, every IME and every paste gives the same document, with undo that never loses a keystroke. contentEditable lets each browser write its own HTML; here the box is drawn from the model and one hidden textarea receives keys, IME composition, paste and the phone keyboard.

Edge cases handled (each one tested):
- IME composition: unconfirmed text shown underlined, nothing written until the IME commits; composition replaces a selection.
- Rich HTML paste: only paragraphs, bold, italic, underline survive; the HTML is parsed in an inert document, so a script tag or an image onerror never runs.
- 10,000-character paste in well under a second; over 100,000 characters refused with a message, the text kept, also when pasting onto the slide with no box in edit mode.
- Emoji ZWJ sequences and flags move and delete as one character; Hebrew and Arabic paragraphs take their own direction and alignment.
- Delete across bold and italic runs keeps the marks on both sides; bold at a collapsed caret applies to what you type next.
- An empty new text box disappears when you leave it, with its undo step; a box grows to fit what you type or paste, and a paste onto the slide makes a box sized to its text.
- Rectangle and Ellipse draw by dragging on the slide; a click drops the default size, Esc cancels.
- Back after the first edit returns to the original dossier; the copy stays saved.
- Esc closes every dialog.
- Linked sheet renamed or deleted: the chart keeps its last values and says the link is broken.

Verification, all in the repository:
1. Hostile-edit suite: 29 cases with real key presses in Playwright, 85/85 runs pass in Chromium 156, WebKit 27, Firefox 157 (the real-IME case runs in Chromium only). Any page or console error fails a case.
2. PDF fidelity: every word in the exported PDF compared word for word with the editor: 2,000 of 2,017 within 1 px.
3. Linked chart and table: 30 random edits typed into the Sheets UI, each chart bar and table cell checked against the raw CO2 file: 0 wrong of 1,854.
4. Formula engine: 111/111 held-out cases match LibreOffice; incremental recalculation 17.3× faster than a full pass with 0 mismatches. 202 unit and engine tests pass.

Finale plan: the same method on the revealed product: core behaviours written down in the first hours, one renderer, a hostile-input suite written before the features, every bug turned into a test, live deploy from hour 6.

**Primary stack for the 72-hour Finale:** React 19, TypeScript, Vite, hand-written CSS tokens, Vitest + Playwright (Chromium, WebKit, Firefox), IndexedDB; static deploy on Fly.io from hour 6; no UI kit

**AI tools plan & disclosure:** Solo entry, built with AI coding agents: Claude (Anthropic) through Claude Code. I set the brief, the quality bar and the process the agents work to (idea first, one build, measure everything, independent judges) and decide what ships; the agents designed and wrote the code, tests and the dossier deck. Separate agents wrote the formula oracle cases without seeing the engine, and fresh agents judged each round. In the Finale I work the same way. No third-party templates or UI kits; open-source libraries are React, Vite, Vitest, Playwright and Lucide icons. Disclosed in the README and the dossier.
