// The Round 1 dossier, authored as a deck in the editor it describes. The PDF that goes to the
// judges is this deck, exported by the editor's own Export PDF. Numbers come from numbers.json.
import N from '../../numbers.json';
import { Deck, El, Slide, text, shape, uid } from './model';
import type { Run, Paras } from './text';

export const LIVE = 'https://hk-clone-hackathon-hax-ba.fly.dev';
export const REPO = 'https://github.com/ToukoUrsin/sheets-rebuilt';

type NS = typeof N & { slides?: {
  suite?: { cases: number; passed: number; total: number; engines: string[] };
  pdf?: { words: number; within1px: number; unmatched: number; maxOff: number };
  linked?: { edits: number; bars: number; tableCells: number; mismatches: number };
} };
const n = N as NS;
const sl = n.slides;

const INK = '#1f2328', MUTED = '#59636e', ACC = '#c2410c', BLUE = '#1f6feb', SOFT = '#f6f4f1', LINE = '#e1e4e8';

/** "plain **bold** _italic_" -> runs */
function md(s: string): Run[] {
  const out: Run[] = [];
  const re = /\*\*(.+?)\*\*|_(.+?)_/g;
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: m[1], b: true } : { t: m[2], i: true });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out.length ? out : [{ t: '' }];
}
const P = (...lines: string[]): Paras => lines.map(md);

function head(kicker: string, title: string): El[] {
  return [
    shape('rect', 0, 0, 960, 6, ACC),
    text(46, 26, 700, 26, P(kicker.toUpperCase()), { size: 12, color: ACC }),
    text(46, 48, 868, 50, P('**' + title + '**'), { size: 28, color: INK }),
  ];
}
function foot(i: number): El[] {
  return [text(46, 506, 600, 24, P('Slides, rebuilt · Touko Ursin · Clone Hackathon build · not affiliated with Google'), { size: 11, color: MUTED }), text(780, 506, 134, 24, P(String(i)), { size: 11, color: MUTED, align: 'right' })];
}
const S = (els: El[], i: number, bg = '#ffffff'): Slide => ({ id: uid(), bg, els: [...els, ...foot(i)] });
const card = (x: number, y: number, w: number, h: number, paras: Paras, o: Partial<El> = {}) => [
  shape('rect', x, y, w, h, o.fill || SOFT, { radius: 8 }),
  text(x + 6, y + 6, w - 12, h - 12, paras, { size: 15, color: INK, ...o, fill: undefined }),
];
const box = (x: number, y: number, w: number, h: number, label: string, fill: string, color = '#ffffff') =>
  shape('rect', x, y, w, h, fill, { radius: 6, paras: P(label), size: 13, color });

const fx = (v: number, d = 1) => v.toFixed(d);

export function dossierDeck(): Deck {
  let i = 0;
  const slides: Slide[] = [];
  const add = (els: El[], bg?: string) => slides.push(S(els, ++i, bg));

  // 1 cover
  add([
    shape('rect', 0, 0, 960, 6, ACC),
    text(46, 64, 868, 24, P('CLONE HACKATHON BY HAX.BABY · ROUND 1 DOSSIER · TOUKO URSIN'), { size: 13, color: ACC }),
    text(46, 104, 868, 84, P('**Slides, rebuilt**'), { size: 62 }),
    text(46, 192, 820, 100, P('A clean-room presentation editor. **This dossier was made in it and exported from it**, and its chart is linked to my spreadsheet clone, which runs the same formula engine.'), { size: 22, color: '#3d444d' }),
    ...card(46, 318, 560, 112, P('**Open this deck live and edit your own copy**', 'Your first edit makes a private copy in your browser. Export PDF gives you your own version of this file.'), { size: 15 }),
    text(52, 434, 560, 28, P(LIVE.replace('https://', '')), { size: 16, color: BLUE, href: LIVE + '/' }),
    text(52, 462, 560, 28, P('Source: ' + REPO.replace('https://', '')), { size: 14, color: BLUE, href: REPO }),
    shape('rect', 660, 318, 254, 172, '#fde7d9', { radius: 8 }),
    text(672, 326, 232, 160, P('**Two products, one engine**', 'Slides, rebuilt (this deck)', 'Sheets, rebuilt (' + n.oracle.matched + '/' + n.oracle.cases + ' formula cases match LibreOffice)', 'Both live, both public.'), { size: 14, color: '#7a2a06' }),
  ]);

  // 2 what and why
  add([
    ...head('Overview', 'What I rebuilt, and why a slide editor'),
    ...card(46, 112, 420, 280, P('**Slides, rebuilt**', 'Filmstrip, canvas, text and shape boxes, smart guides, its own text model with IME, undo for everything, present mode, a layer view, and Export PDF with vector text.', '', '_Why:_ a slide editor holds most of what a sealed Round 2 product can ask for: a canvas, a document model, rich text, selection, keyboard shortcuts, persistence and print.')),
    ...card(494, 112, 420, 280, P('**Sheets, rebuilt** (shipped first)', 'Formula engine with ' + n.functions + ' functions, a dependency graph that recalculates only what changed, cycle detection and a virtualised grid, opened on ' + n.dataset.rows.toLocaleString('en-US') + ' rows of real CO2 data.', '', '_Link:_ the chart on slide 9 reads a range of the spreadsheet through the same engine. Change the sheet and the slide offers Update.')),
    text(46, 410, 868, 80, P('Both run at ' + LIVE.replace('https://', '') + ' (/ for this deck, /sheets for the spreadsheet), save to your browser (IndexedDB) and need no sign-in. Code, tests and history are public.'), { size: 16, color: MUTED }),
  ]);

  // 3 dissected
  const beh: [string, string][] = [
    ['Select, move, resize', 'Snaps to the edges and centres of the slide and of other boxes within 6 screen pixels, with a pink guide. Alt turns snapping off; Shift keeps the ratio.'],
    ['Type into a box', 'One text model (paragraphs of runs). A hidden textarea takes keys and IME input; caret and selection are drawn from the model, so all browsers behave alike.'],
    ['Filmstrip', 'Thumbnails are the same renderer at 1/6 scale. Arrow keys move between slides; Ctrl+arrows move a slide; Enter adds one.'],
    ['Present', 'Full screen, keys or click to advance, links stay live, Esc returns to the slide you ended on.'],
    ['Linked chart', 'A snapshot of a sheet range. When the sheet changes, a chip says so and Update pulls the new values; undo puts the old ones back.'],
    ['Export PDF', 'A print stylesheet sets 960 × 540 px pages, so every slide is one page with real, selectable text and working links.'],
  ];
  add([
    ...head('1 · The reference, dissected', 'Six behaviours that make a slide editor feel right'),
    ...beh.flatMap(([t, d], k) => card(46 + (k % 2) * 440, 108 + Math.floor(k / 2) * 128, 428, 116, P('**' + (k + 1) + '. ' + t + '**', d), { size: 14 })),
  ]);

  // 4 component tree
  const B1 = '#1f2328', B2 = '#3d5a80', B3 = '#7a8796';
  add([
    ...head('1 · Component hierarchy', 'One store, one renderer, thin views'),
    // connectors (thin rectangles): SlidesApp to its views, the views that draw through SlideView, SlideView to its parts
    ...[[479, 148, 2, 16], [112, 164, 724, 2], ...[112, 240, 355, 470, 582, 694, 835].map((x) => [x - 1, 164, 2, 16]),
      ...[355, 470, 582, 694, 835].map((x) => [x - 1, 216, 2, 12]), [354, 227, 482, 2], [479, 228, 2, 16],
      [479, 284, 2, 8], [440, 291, 397, 2], ...[440, 572, 704, 836].map((x) => [x - 1, 292, 2, 8])].map(([x, y, w, h]) => shape('rect', x, y, w, h, '#9aa4b0')),
    box(380, 108, 200, 40, 'SlidesApp', B1),
    box(46, 180, 132, 36, 'Title bar + menus', B2), box(190, 180, 100, 36, 'Toolbar', B2), box(302, 180, 106, 36, 'Filmstrip', B2), box(420, 180, 100, 36, 'Stage', B2), box(532, 180, 100, 36, 'Present', B2), box(644, 180, 100, 36, 'Explode', B2), box(756, 180, 158, 36, 'Print pages (PDF)', B2),
    box(380, 244, 200, 40, 'SlideView: the one renderer', ACC),
    box(380, 300, 120, 34, 'ElView', B3), box(512, 300, 120, 34, 'TextBody', B3), box(644, 300, 120, 34, 'Chart (SVG)', B3), box(776, 300, 120, 34, 'Table', B3),
    box(46, 244, 300, 40, 'Stage overlay: handles, guides, caret', B3),
    box(46, 300, 300, 34, 'Stage textarea (hidden): keys, IME, paste', B3),
    ...card(46, 384, 420, 108, P('**DeckStore** (src/slides/store.ts)', 'Holds the deck, selection, text caret and undo stack. Views subscribe with useSyncExternalStore; every command is one method.'), { size: 13 }),
    ...card(494, 384, 420, 108, P('**Shared with Sheets**', 'Workbook (parser, dependency graph, ' + n.functions + ' functions) and number formats. linked.ts reads the spreadsheet through them.'), { size: 13 }),
    text(596, 240, 320, 50, P('Filmstrip, Present, Explode and Print all draw through SlideView, so the PDF is what the editor shows.'), { size: 12, color: MUTED }),
  ]);

  // 5 visual system
  const sw: [string, string][] = [[INK, 'Ink #1f2328'], [MUTED, 'Muted #59636e'], [ACC, 'Accent #c2410c'], [BLUE, 'Focus #1f6feb'], ['#eef2f6', 'Tool #eef2f6'], ['#e5208a', 'Guide #e5208a']];
  add([
    ...head('2 · Visual system and responsive strategy', 'Tokens first, then three layouts'),
    ...sw.flatMap(([c, l], k) => [shape('rect', 46 + k * 145, 112, 34, 34, c, { radius: 6, stroke: c === '#eef2f6' ? LINE : undefined }), text(84 + k * 145, 110, 108, 40, P(l.split(' ')[0], l.split(' ')[1]), { size: 12, color: INK })]),
    ...card(46, 168, 280, 196, P('**Type**', 'Inter (OFL), bundled as TrueType: Latin text embeds the same glyphs in every PDF; other scripts use system fonts.', 'UI 14 / menus 14 / title 18.', 'Slides: 62 cover, 28 titles, 14 to 22 body.'), { size: 13 }),
    ...card(340, 168, 280, 196, P('**Space and depth**', '4 px grid; toolbar is one 40 px pill; 8 px card radius.', 'Depth: slide sits on a 1+4 px shadow; menus and dialogs on 2+8 px and 12+40 px.'), { size: 13 }),
    ...card(634, 168, 280, 196, P('**Hand-written CSS**', 'No UI kit, no template, no copied styles. Colours, spacing and type are my own neutral set.'), { size: 13 }),
    text(46, 378, 868, 26, P('**1440 → 900 → 390 px**'), { size: 15 }),
    text(46, 404, 868, 96, P('**Wide:** filmstrip left, slide fitted to the space.  **Under 900:** secondary links fold away; the clone label moves under the title bar.  **Under 700:** the slide comes first at full width and the filmstrip becomes a grid of thumbnails under it; the toolbar and menus scroll instead of wrapping; double-tap edits text with the phone keyboard (the same hidden textarea).'), { size: 14, color: '#3d444d' }),
  ]);

  // 6 state machine and persistence
  add([
    ...head('3 · State machine and persistence', 'Every gesture is a state; every change is one undo step'),
    // the transition table: each state, then its events and where they lead
    ...([
      ['Idle', B3, 'click an object → Selected · drag on the empty slide → Marquee'],
      ['Selected', B2, 'drag → Moving · handle → Resizing · second click, Enter or typing → Editing text · Esc → Idle'],
      ['Moving, Resizing', B3, 'release → Selected, one undo step (Alt turns snapping off)'],
      ['Marquee', B3, 'release → Selected: every object it touches'],
      ['Editing text', ACC, 'IME starts → Composing · Esc → Selected (an empty new box is removed with its undo step)'],
      ['Composing (IME)', '#9a3412', 'IME commits → Editing text; only then is the text written to the deck'],
      ['Drawing', B3, 'Rectangle or Ellipse armed · drag or click → the new shape, Selected · Esc → Idle'],
      ['Present, Explode', B1, 'from Idle or Selected: Ctrl+Enter or X · Esc → back to the slide you were on'],
    ] as [string, string, string][]).flatMap(([st, c, tr], i) => [box(46, 108 + i * 48, 136, 34, st, c), text(190, 104 + i * 48, 340, 49, P(tr), { size: 13, color: '#3d444d' })]),
    ...card(540, 104, 374, 392, P(
      '**Persistence**',
      '**Document:** plain JSON (slides → elements → paragraphs → runs).',
      '**Undo:** snapshots, up to 300 steps; typing merges word by word; undo returns to the slide and caret where the change was made.',
      '**Saving:** IndexedDB, 400 ms after the last change and on page hide.',
      '**Original vs copy:** the dossier is read-only; the first edit forks it to /d/<id> and says so.',
      '**Two tabs:** when another tab saves the same deck, an idle tab loads the newer version; a tab with unsaved changes pauses saving and asks which version to keep.',
      '**Loading and offline:** the page shell paints at once, then the deck opens from IndexedDB; after that nothing needs the network, as there is no server.',
    ), { size: 13 }),
  ]);

  // 7 text
  const suite = sl?.suite ? sl.suite.cases + ' cases, ' + sl.suite.passed + '/' + sl.suite.total + ' runs pass in ' + sl.suite.engines.join(', ') + ' (the real-IME case runs in Chromium only)' : 'Hostile-edit suite: see numbers.json';
  add([
    ...head('3 · The hard part', 'Text you can mistype into'),
    text(46, 104, 440, 300, P(
      'contentEditable lets each browser write its own HTML into the box, so the same keystrokes give different documents in Chrome, Safari and Firefox.',
      '',
      'Here the box is drawn from the model, and **one hidden textarea** receives typing, IME composition, paste and the phone keyboard. Every edit is a splice on one string with one mark per character; the caret is a single number.',
      '',
      'Paste keeps only paragraphs, bold, italic and underline. HTML is parsed into an inert document, so scripts never run and images never load.',
    ), { size: 14, color: '#3d444d' }),
    ...card(510, 104, 404, 300, P(
      '**The hostile-edit suite** (Playwright)',
      'IME composition (Japanese, and the real Chrome IME), rich HTML paste with a script tag, a 10,000-character paste, emoji ZWJ sequences, Arabic and Hebrew, delete across bold and italic runs, select all then type, undo across slides, word jumps, wrapped paragraphs, drawing shapes and text boxes, placeholders, Back, reload (deck and sheet).',
      '',
      '**' + suite + '.**',
    ), { size: 14 }),
    text(46, 420, 868, 70, P('Measured on the commit that built this PDF; the counts above are read from numbers.json at build time.'), { size: 12, color: MUTED }),
  ]);

  // 8 shortcuts and edge cases
  add([
    ...head('4 · Shortcuts, motion and edge cases', 'What happens when you do the unexpected'),
    ...card(46, 104, 360, 392, P(
      '**Shortcuts** (Ctrl/⌘ + / lists all)',
      'Double-click or Enter: edit text · Esc: stop',
      'Ctrl+B / I / U: bold, italic, underline',
      'Ctrl+Z / Y: undo, redo (text and objects)',
      'Ctrl+D duplicate · Del delete · Tab next object',
      'Arrows nudge 8 px, Shift+arrows 1 px',
      'Ctrl+↑/↓ forward/backward · Ctrl+M new slide',
      'Ctrl+Enter present · Ctrl+P export',
      'X explode into layers (typing on a selected text box edits it)',
      '',
      '**Focus:** a 2 px #1f6feb ring on every control; Tab walks the menus and toolbar, and cycles objects once one is selected.',
      '**Motion:** caret blinks at 1.06 s; layers explode in 0.8 s; all of it stops under prefers-reduced-motion.',
    ), { size: 13 }),
    ...card(420, 104, 494, 392, P(
      '**Edge cases handled**',
      'An empty new text box disappears when you leave it, with its undo step; a box grows to fit while you type or paste, and a paste onto the slide makes a box sized to its text.',
      'A box holds up to 100,000 characters; past that you get a message, not a frozen tab.',
      'Emoji like 👩‍👩‍👧 and flags move and delete as one character.',
      'Right-to-left paragraphs take their direction and alignment from their own text.',
      'Back after your first edit returns to the original; your copy stays saved.',
      'If the linked sheet is renamed or deleted, the chart keeps its last values and says the link is broken.',
      'Storage full or blocked: a red banner says the change is not saved; the tab keeps it.',
      'A copy opened in another browser explains that copies live in the browser that made them.',
      'Unknown URL: a static 404 page with the clone label.',
      'Console: every browser suite fails a case on any page error or console error.',
    ), { size: 13 }),
  ]);

  // 9 linked chart
  const chart: El = {
    ...shape('rect', 46, 104, 548, 388, '#ffffff'), type: 'chart', color: INK,
    paras: P('CO2 per person (tonnes), from the Compare sheet'),
    link: { sheet: 'Compare', range: 'A3:C29' },
    chart: { labels: [], series: [], at: 0 },
  };
  add([
    ...head('Linked to Sheets, rebuilt', 'This chart and table read the spreadsheet'),
    chart,
    ...card(608, 104, 306, 124, P(
      '**Try it**',
      '1. Open /sheets, Compare tab.',
      '2. Type another country in B2.',
      '3. Come back: the chart and the table say the sheet changed. Press Update; undo puts the old values back.',
    ), { size: 13 }),
    {
      ...shape('rect', 608, 250, 306, 230, '#ffffff'), type: 'table', color: INK, size: 12,
      link: { sheet: 'Compare', range: 'A25:D29', header: 'A3:D3' },
      table: { head: [], rows: [], at: 0 },
    } as El,
  ]);

  // 10 numbers
  const big = (x: number, y: number, w: number, h: number, num: string, what: string) => [
    shape('rect', x, y, w, h, SOFT, { radius: 8 }),
    text(x + 10, y + 12, w - 20, 44, P('**' + num + '**'), { size: 30, color: INK }),
    text(x + 10, y + 58, w - 20, h - 64, P(what), { size: 14, color: '#3d444d' }),
  ];
  const k = (v: number) => v.toLocaleString('en-US');
  add([
    ...head('Measured, not claimed', 'Numbers from the final commit'),
    ...big(46, 104, 280, 182, n.oracle.matched + '/' + n.oracle.cases, 'formula cases match LibreOffice. A separate agent wrote them without seeing the engine.'),
    ...big(340, 104, 280, 182, fx(n.speedup.median) + '× faster', 'an edit recalculates ' + n.incremental.medianCells + ' of ' + k(n.full.cells) + ' formulas in ' + fx(n.incremental.medianMs) + ' ms, against ' + Math.round(n.full.medianMs) + ' ms for all (median of ' + n.edits + ' edits).'),
    ...big(634, 104, 280, 182, k(n.tests.passed) + ' tests', 'pass in the repository: text model, links, formula engine, oracle and app.'),
    ...(sl?.suite ? big(46, 300, 280, 196, sl.suite.passed + '/' + sl.suite.total, 'hostile-edit runs pass: ' + sl.suite.cases + ' cases in each of ' + sl.suite.engines.join(', ') + ' (real IME: Chromium only), driven by Playwright.') : big(46, 300, 280, 196, '—', 'Hostile-edit suite: see numbers.json')),
    ...(sl?.pdf ? big(340, 300, 280, 196, k(sl.pdf.within1px) + '/' + k(sl.pdf.words), 'words in this PDF sit within 1 px of where the editor draws them. ' + (sl.pdf.words - sl.pdf.within1px) + ' do not: ' + sl.pdf.unmatched + ' read differently by pdftotext, the rest are off by at most ' + fx(sl.pdf.maxOff, 1) + ' px (the worst is a colour emoji).') : big(340, 300, 280, 196, '—', 'PDF fidelity: see numbers.json')),
    ...(sl?.linked ? big(634, 300, 280, 196, sl.linked.mismatches + ' wrong', 'values out of ' + k(sl.linked.bars + sl.linked.tableCells) + ' (chart bars and table cells) after ' + sl.linked.edits + ' random edits typed into the Sheets UI, each checked against the raw CO2 data.') : big(634, 300, 280, 196, '—', 'Linked chart: see numbers.json')),
  ]);

  // 11 shipped proof and roles
  add([
    ...head('5 · Shipped proof and team roles', 'One builder, AI agents, everything public'),
    ...card(46, 104, 420, 250, P(
      '**Touko Ursin**, solo (Helsinki, Finland)',
      'Runs the build: sets the brief, the quality bar and the hackathon framework the agents work to (idea first, one build, measure everything, independent judges), and decides what ships.',
      '',
      '14 hackathon wins, including 2nd overall at Junction 2026.',
    ), { size: 14 }),
    ...card(494, 104, 420, 250, P(
      '**AI disclosure**',
      'Built with AI coding agents (Claude, by Anthropic, through Claude Code) under my direction. The agents designed and wrote the code, tests and this deck; separate agents wrote the oracle cases without seeing the engine, and fresh agents judged each round.',
      '',
      'No template or UI kit. Nothing of the reference product (code, CSS, icons, fonts, images) was copied or scraped.',
    ), { size: 14 }),
    text(46, 372, 868, 30, P('**Proof you can open**'), { size: 15 }),
    text(46, 400, 868, 28, P('Live: ' + LIVE.replace('https://', '') + '  (deck at /, spreadsheet at /sheets, benchmark at /bench)'), { size: 14, color: BLUE, href: LIVE + '/' }),
    text(46, 428, 868, 28, P('Code and commit history: ' + REPO.replace('https://', '')), { size: 14, color: BLUE, href: REPO }),
    text(46, 456, 868, 40, P('Licences: my code MIT; Inter and DejaVu fonts under their own free licences; CO2 data from Our World in Data, CC BY 4.0.'), { size: 12, color: MUTED }),
  ]);

  // 12 72-hour plan
  const plan: [string, string][] = [
    ['0–4 h', 'Use the target for an hour. Write the 4–6 core behaviours and a token sheet (colour, type, space, depth) from screenshots.'],
    ['4–12 h', 'Document model and store, one renderer, routes. Deploy an empty shell to Fly so every later commit is live.'],
    ['12–40 h', 'The core behaviours, one at a time, each with a test that drives the real UI.'],
    ['40–56 h', 'Keyboard shortcuts, undo for everything, persistence, the hostile-input list.'],
    ['56–66 h', '390 px layout, focus states, empty and error states, reduced motion.'],
    ['66–72 h', 'Freeze, measure, record the walkthrough, write the README from numbers.json.'],
  ];
  add([
    ...head('Round 2', 'If shortlisted: the 72-hour plan'),
    ...plan.flatMap(([t, d], k) => [
      shape('rect', 46, 108 + k * 62, 96, 50, k === 2 ? ACC : '#3d5a80', { radius: 6, paras: P('**' + t + '**'), size: 15 }),
      text(154, 108 + k * 62, 760, 50, P(d), { size: 15, valign: 'middle', color: '#3d444d' }),
    ]),
  ]);

  return { v: 1, title: 'Slides, rebuilt: Round 1 dossier', slides };
}
