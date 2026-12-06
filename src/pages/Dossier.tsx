// Round 1 dossier: the replication blueprint, rendered from the same repository as the proof clone.
// Every number on this page is read from numbers.json (written by `npm run numbers`).
import { useState } from 'react';
import N from '../../numbers.json';
import './page.css';

const REPO = 'https://github.com/ToukoUrsin/sheets-rebuilt';
const LIVE = 'https://hk-clone-hackathon-hax-ba.fly.dev';
const src = (path: string) => REPO + '/blob/main/' + path;
const ms = (x: number) => (x < 10 ? x.toFixed(1) : Math.round(x).toString());

export function PageHeader({ active }: { active: 'dossier' | 'bench' }) {
  return (
    <header className="ph">
      <a href="/" className="ph-brand"><span className="ph-logo" aria-hidden="true" />Sheets, rebuilt</a>
      <nav>
        <a href="/">Open the spreadsheet</a>
        <a href="/dossier" aria-current={active === 'dossier' ? 'page' : undefined}>Dossier</a>
        <a href="/bench" aria-current={active === 'bench' ? 'page' : undefined}>Benchmark</a>
        <a href={REPO}>Source</a>
      </nav>
      <span className="ph-label">Clone Hackathon build · not affiliated with Google</span>
    </header>
  );
}

function Layers() {
  const [open, setOpen] = useState(true);
  const layers: [string, string, string][] = [
    ['Overlays', 'selection, colored formula references, fill handle, cell editor, error tip, menus', '#1f6feb'],
    ['Cells', 'only the cells in view are in the DOM, out of millions; text spills into empty neighbours', '#15803d'],
    ['Headers', 'column and row headers move with the scroll by transform, not by re-render', '#8250df'],
    ['Formula bar', 'name box (type B7 or A1:C10 to jump) and the same formula input as the cell', '#bc4c00'],
    ['Toolbar', 'one 40 px pill; scrolls sideways on a phone instead of wrapping', '#0a7e8c'],
    ['Title bar', 'document name, save state, clone label, menu', '#59636e'],
  ];
  return (
    <figure className="layers-fig">
      <button type="button" className="pill" onClick={() => setOpen(!open)} aria-pressed={open}>{open ? 'Stack the layers' : 'Explode the layers'}</button>
      <div className={'layers' + (open ? ' open' : '')} aria-label="Layer view of the interface">
        {layers.map(([name, what, color], i) => (
          <div key={name} className="layer" style={{ ['--i' as string]: layers.length - 1 - i, borderColor: color }}>
            <b style={{ color }}>{name}</b><span>{what}</span>
          </div>
        ))}
      </div>
      <figcaption>The screen is six layers. Only the cell layer grows with the data; everything above it is a fixed number of elements.</figcaption>
    </figure>
  );
}

function StateMachine() {
  // nodes: x, y, label
  const n = {
    ready: [110, 90, 'Ready', 'a cell or range is selected'],
    edit: [490, 90, 'Editing', 'typing replaces / F2 keeps'],
    point: [490, 245, 'Pointing', 'formula: a click inserts a ref'],
    select: [110, 245, 'Selecting', 'drag, Shift+arrows'],
    fill: [110, 370, 'Filling', 'dragging the fill handle'],
  } as const;
  const box = (k: keyof typeof n) => {
    const [x, y, t, s] = n[k];
    return (
      <g key={k}>
        <rect x={x - 80} y={y - 26} width={160} height={52} rx={10} className="sm-node" />
        <text x={x} y={y - 4} textAnchor="middle" className="sm-t">{t}</text>
        <text x={x} y={y + 14} textAnchor="middle" className="sm-s">{s}</text>
      </g>
    );
  };
  const arrow = (d: string, label: string, lx: number, ly: number) => (
    <g key={label + d}>
      <path d={d} className="sm-a" markerEnd="url(#ah)" />
      <text x={lx} y={ly} textAnchor="middle" className="sm-l">{label}</text>
    </g>
  );
  return (
    <svg viewBox="-40 30 640 400" className="sm" role="img" aria-label="Editing state machine">
      <defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#59636e" /></marker></defs>
      {arrow('M190,80 L410,80', 'type a key · Enter · F2 · double-click', 300, 70)}
      {arrow('M410,102 L190,102', 'Enter/Tab: save + move · Esc: cancel', 300, 122)}
      {arrow('M470,116 L470,219', 'click a cell after = ( , + …', 390, 170)}
      {arrow('M510,219 L510,116', 'keep typing', 555, 170)}
      {arrow('M90,116 L90,219', 'drag / Shift', 48, 170)}
      {arrow('M130,219 L130,116', 'release', 160, 170)}
      {arrow('M110,271 L110,344', 'grab the handle', 180, 310)}
      {arrow('M30,375 C-25,375 -25,95 30,95', 'release: series or copy', 110, 414)}
      {box('ready')}{box('edit')}{box('point')}{box('select')}{box('fill')}
    </svg>
  );
}

const behaviours: { title: string; seen: string; how: string; code: string; codeLabel: string }[] = [
  {
    title: '1. Editing a cell',
    seen: 'A selected cell takes keystrokes directly: typing replaces the content, Enter or F2 edits it in place, Enter saves and moves down, Tab moves right, Esc throws the edit away. Arrow keys save and move only when you started by typing over the cell. Missing closing brackets are added on save.',
    how: 'One editing record {sheet, row, col, text, fresh} in the app controller. The cell editor and the formula bar are the same component bound to that record, so they never disagree.',
    code: 'src/state/app.ts', codeLabel: 'app.ts: startEdit / commitEdit',
  },
  {
    title: '2. Writing a formula',
    seen: 'Typing = turns on formula mode: each reference gets its own colour, in the text and as a box on the grid. Clicking a cell after an operator inserts its reference; a second click replaces it; dragging makes a range. A list of functions follows the letters you type and a hint shows the current argument.',
    how: 'A small tolerant scanner reads the half-typed text (it can not be parsed yet) for references, the word at the caret and the open call. The colours come from a mirror layer behind a transparent input.',
    code: 'src/ui/formulaText.ts', codeLabel: 'formulaText.ts',
  },
  {
    title: '3. Recalculation',
    seen: 'Change one number and everything that depends on it updates at once, across sheets. A loop shows #REF! with "Circular dependency detected." and recovers as soon as the loop is broken.',
    how: 'Each formula registers what it reads: single cells in a reverse map, ranges in a per-column index. An edit collects the dirty set by walking dependents, orders it with Kahn\'s algorithm, and Tarjan\'s algorithm finds the cycles among what is left. SUMIF-style lookups build one hash index per range per pass.',
    code: 'src/engine/workbook.ts', codeLabel: 'workbook.ts: recalc',
  },
  {
    title: '4. A big grid that stays fast',
    seen: '1,000 rows and 26 columns on a new sheet, more as data grows; smooth scrolling; text that runs into empty cells on its right; headers that follow the scroll.',
    how: 'Only cells in the viewport plus a small margin are rendered. Column positions are a prefix-sum array searched by bisection; row height is fixed at 21 px. Headers move by CSS transform in the scroll handler, the cell window updates once per animation frame.',
    code: 'src/ui/Grid.tsx', codeLabel: 'Grid.tsx',
  },
  {
    title: '5. Copy, paste and the fill handle',
    seen: 'Copied formulas shift their relative references and keep the $-anchored ones. Pasting a block into a larger multiple repeats it. Dragging the fill handle continues 10, 20 → 30, 40 and copies formulas down. Text pasted from other apps arrives as tab-separated rows.',
    how: 'References are re-printed from the parsed formula with an offset, so the shift is exact and out-of-sheet references turn into #REF!. Clipboard text is read and written with quotes escaped like the original.',
    code: 'src/engine/refs.ts', codeLabel: 'refs.ts: print with offset',
  },
  {
    title: '6. Sheets as tabs',
    seen: 'Renaming a sheet rewrites every formula that points at it. Deleting a sheet turns those references into #REF!, and undo brings back both the sheet and the original formula text.',
    how: 'Rename and delete go through the same reference printer; the delete command records the formulas it is about to rewrite so the undo entry can restore them exactly.',
    code: 'src/state/app.ts', codeLabel: 'app.ts: deleteSheet',
  },
];

const tokens: [string, string, string][] = [
  ['--ink', '#1f2328', 'text'], ['--muted', '#59636e', 'secondary text'], ['--line', '#e1e4e8', 'chrome borders'],
  ['--grid', '#e6e8eb', 'cell lines'], ['--head', '#f6f8fa', 'headers'], ['--accent', '#1f6feb', 'selection, focus'],
  ['--tool', '#eef2f6', 'toolbar pill'], ['--green', '#15803d', 'logo'], ['error', '#b42318', 'error values and triangle'],
];

const edges: [string, string][] = [
  ['=B12 in B11 and =B11 in B12', 'Both show #REF! "Circular dependency detected."; cells that read them show #REF!; breaking the loop recovers everything.'],
  ['=1/0, =NOPE(1), ="a"*2, =SQRT(-4)', '#DIV/0!, #NAME?, #VALUE!, #NUM!, each with a sentence that says why, shown when the cell is selected.'],
  ['=((((…5,000 levels…))))', 'Parses or fails with #ERROR! inside 2 s; never freezes the tab (tested).'],
  ['A chain of 20,000 formulas', 'Recalculated without recursion; one edit at the top recomputes exactly 19,999 cells (tested).'],
  ['=Later!A1 before sheet "Later" exists', '#REF! "Sheet does not exist", resolves by itself when the sheet is created.'],
  ['Rename a sheet to an existing name or a:b', 'Refused with the reason, in place, before anything changes.'],
  ['Delete the last sheet', 'Refused: a spreadsheet keeps at least one sheet.'],
  ['Select everything and format it / paste 1,000,000 cells', 'Capped (200,000 cells) with a message instead of locking the page.'],
  ['Storage blocked (private window) or full', 'A banner says changes stay only until the tab closes; editing keeps working.'],
  ['The same spreadsheet open in two tabs', 'The other tab pauses its saving and shows a banner: load the newer version or keep its own.'],
  ['Unclosed brackets: =SUM(A1:A3', 'Closed on save, like the original.'],
  ['Typing $1,200.50, 1,200 or 12.5%', 'Stored as numbers with a currency, number or percent format, so formulas can add them; "1,2" stays text.'],
  ['=AVERAGE(A1) where A1 holds text', '#DIV/0!: a referenced text cell is skipped like inside a range, as in the original. =MAX() with nothing inside is an error, not 0.'],
  ['Pasted text with tabs and quotes from another app', 'Split into cells with quotes honoured; quotes are doubled when copying out.'],
];

export default function Dossier() {
  const n = N;
  const inc = n.incremental, full = n.full;
  return (
    <div className="page">
      <PageHeader active="dossier" />
      <main className="doc">
        <p className="kicker">Clone Hackathon · Round 1 dossier · Touko Ursin, Helsinki (solo)</p>
        <h1>How I would rebuild any app in 72 hours, shown on a spreadsheet</h1>
        <p className="lede">
          My reference product is <b>Google Sheets</b>. To show the plan works I built the proof first: a clean-room spreadsheet with its own formula engine,
          running at <a href={LIVE}>{LIVE.replace('https://', '')}</a> on {n.dataset.rows.toLocaleString('en-US')} rows of real CO2 data, with the code and its history at <a href={REPO}>github.com/ToukoUrsin/sheets-rebuilt</a>.
          No code, style, icon or asset of the original was copied; I studied it by using it.
        </p>
        <div className="stats">
          <div><b>{n.workbook.formulas.toLocaleString('en-US')}</b><span>live formulas in the sample workbook</span></div>
          <div><b>{ms(inc.medianMs)} ms</b><span>median recalculation after an edit ({inc.medianCells} cells), 95% CI {ms(inc.ci95[0])}–{ms(inc.ci95[1])}</span></div>
          <div><b>{n.speedup.median.toFixed(1)}×</b><span>faster than recomputing all {full.cells.toLocaleString('en-US')} formulas ({ms(full.medianMs)} ms), CI {n.speedup.ci95[0].toFixed(1)}–{n.speedup.ci95[1].toFixed(1)}×</span></div>
          <div><b>{n.oracle?.matched}/{n.oracle?.cases}</b><span>held-out formula cases that match LibreOffice Calc</span></div>
        </div>
        <p className="fine">Measured with <code>npm run numbers</code> on {n.machine.cores} cores ({n.machine.cpu}, Node {n.machine.node}), {n.edits} seeded edits to real cells, bootstrap confidence intervals. Values after every incremental edit were compared with a full recomputation: {n.mismatches} mismatches. You can rerun the comparison in your own browser on the <a href="/bench">benchmark page</a>, or watch the <a href="/walkthrough.mp4">walkthrough video</a> (no sound).</p>

        <nav className="toc" aria-label="Contents">
          <a href="#dissect">1 Reference dissected</a><a href="#visual">2 Visual system</a><a href="#state">3 Components, state, persistence</a>
          <a href="#edges">4 Shortcuts and edge cases</a><a href="#plan">5 The 72-hour plan</a><a href="#stack">6 Stack and roles</a><a href="#proof">7 Shipped proof</a><a href="#limits">8 Limits and AI disclosure</a>
        </nav>

        <section id="dissect">
          <h2>1 · The reference, dissected into six behaviours</h2>
          <p>I list what a person sees first, then how the clone produces it. If these six feel right, the product feels right; everything else is a menu item.</p>
          <div className="cards">
            {behaviours.map((b) => (
              <article key={b.title} className="card">
                <h3>{b.title}</h3>
                <p><span className="tag">Seen</span>{b.seen}</p>
                <p><span className="tag how">Built</span>{b.how}</p>
                <a className="code" href={src(b.code)}>{b.codeLabel} →</a>
              </article>
            ))}
          </div>
        </section>

        <section id="visual">
          <h2>2 · Visual system and responsive plan</h2>
          <Layers />
          <div className="two">
            <div>
              <h3>Geometry (measured on screen, not copied)</h3>
              <table className="t">
                <tbody>
                  <tr><td>Title bar</td><td>56 px, title 18 px</td></tr>
                  <tr><td>Toolbar</td><td>40 px pill, 30 px buttons, 20 px separators</td></tr>
                  <tr><td>Formula bar</td><td>30 px; name box 92 px; fx 32 px</td></tr>
                  <tr><td>Grid</td><td>row 21 px, column 100 px, row header 46 px, column header 24 px</td></tr>
                  <tr><td>Sheet tabs + status</td><td>38 px</td></tr>
                  <tr><td>Type</td><td>13 px cells and inputs, 14 px menus, 11 px headers, one family (system UI)</td></tr>
                  <tr><td>Radius / depth</td><td>6 px buttons, 8 px menus, 12 px dialogs; two shadow levels</td></tr>
                </tbody>
              </table>
            </div>
            <div>
              <h3>Tokens</h3>
              <p className="fine">Geometry was measured by eye from screenshots. The colours are my own neutral set, chosen to read like the reference, not sampled from it.</p>
              <table className="t tokens">
                <tbody>{tokens.map(([k, v, use]) => <tr key={k}><td><span className="sw" style={{ background: v }} />{k}</td><td><code>{v}</code></td><td>{use}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
          <h3>From 1440 px to 390 px</h3>
          <p>One layout, two rules. Above 720 px everything sits in one row per band. At 720 px and below: the toolbar scrolls sideways instead of wrapping, the top links fold into the menu, the status bar moves under the tabs, and the clone label wraps instead of being cut. Touch gets its own grammar: tap selects, tap again edits, native momentum scroll, and a 14 px fill handle on coarse pointers.</p>
          <div className="shots">
            <figure><img src="/shots/desktop.png" alt="The clone at 1440 px wide" loading="lazy" /><figcaption>1440 px</figcaption></figure>
            <figure className="phone"><img src="/shots/phone.png" alt="The clone at 390 px wide" loading="lazy" /><figcaption>390 px</figcaption></figure>
          </div>
        </section>

        <section id="state">
          <h2>3 · Component tree, state and persistence</h2>
          <div className="two">
            <div>
              <h3>Component tree</h3>
              <pre className="tree">{`SheetApp
├─ TitleBar ─ DocTitle · SaveBadge · CloneLabel · MainMenu
├─ Toolbar ─ Undo/Redo · NumberFormat · Bold/Italic/Strike
│            · ColorMenu ×2 · Align · ClearFormat · Shortcuts
├─ FormulaBar ─ NameBox · FormulaInput(source="bar")
├─ Grid
│  ├─ ColumnHeaders (virtual, resize handles)
│  ├─ RowHeaders (virtual)
│  └─ Body (scroll owner, keyboard + clipboard target)
│     ├─ Cells (virtual window)
│     ├─ Selection · ClipboardAnts · RefBoxes · FillPreview
│     ├─ ActiveCell · FillHandle · ErrorTip
│     └─ CellEditor = FormulaInput(source="cell")
├─ Footer ─ SheetTabs (rename, menu) · StatusBar
└─ ContextMenu · ShortcutsDialog · Toast`}</pre>
              <p>Routes: <code>/</code> the spreadsheet, <code>/dossier</code> this page, <code>/bench</code> the benchmark; each is its own lazy chunk behind a static HTML shell, so a cold start paints before any script runs.</p>
            </div>
            <div>
              <h3>State model</h3>
              <ul className="dense">
                <li><b>Engine</b> (<code>Workbook</code>, no React): sheets → sparse <code>Map&lt;row·1024+col, Cell&gt;</code>; Cell = raw input, value, parsed formula; plus the dependency graph.</li>
                <li><b>Document</b> (<code>Doc</code>): workbook + per-sheet styles and column widths + title. This is what is saved.</li>
                <li><b>Session</b> (<code>App</code>): active sheet, selection {'{r1,c1,r2,c2, anchor}'}, editing record, clipboard, fill preview, dialogs, save state.</li>
                <li><b>History</b>: every command is one entry of reversible patches (cells, styles, width, sheet add/delete/rename, title) with the selection before and after; 500 steps.</li>
                <li>React reads the controller through <code>useSyncExternalStore</code>; one version counter, no state library.</li>
              </ul>
              <h3>Persistence</h3>
              <ul className="dense">
                <li>Local-first: IndexedDB, versioned schema (<code>v: 1</code>), saved 400 ms after the last change and again when the tab is hidden.</li>
                <li>Two tabs: a BroadcastChannel tells the other tab, which pauses its own saving and offers to load the newer copy instead of silently overwriting it.</li>
                <li>Blocked or full storage: the page says so and keeps working in memory.</li>
                <li>Round 2 plan: the same command log maps onto a server or CRDT later; nothing in the UI talks to storage directly.</li>
              </ul>
            </div>
          </div>
          <h3>Editing state machine</h3>
          <StateMachine />
        </section>

        <section id="edges">
          <h2>4 · Shortcuts, motion and edge cases</h2>
          <div className="two">
            <div>
              <h3>Keyboard (Cmd on a Mac)</h3>
              <table className="t"><tbody>
                {[['Arrows · Shift · Ctrl', 'move · extend · jump to the data edge'], ['Enter / F2 · Esc', 'edit · cancel'], ['Enter · Tab (editing)', 'save and move; inside a range they cycle through it'], ['Ctrl+C / X / V', 'copy, cut, paste with reference shift'], ['Ctrl+D', 'fill down'], ['Ctrl+Z / Y', 'undo / redo, including sheet deletion'], ['Ctrl+B / I · Alt+Shift+5', 'bold / italic · strikethrough'], ['Ctrl+Shift+1 / 4 / 5', 'number / currency / percent'], ['Ctrl+Home / End · PgUp / PgDn', 'first / last data cell · one screen'], ['Ctrl+/', 'all shortcuts']].map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}
              </tbody></table>
              <h3>Motion</h3>
              <p>Almost none, on purpose: a spreadsheet must feel instant. The only animations are the marching border on a copied range and the saving spinner, and both stop under <code>prefers-reduced-motion</code>.</p>
            </div>
            <div>
              <h3>What happens when you try to break it</h3>
              <table className="t edges"><tbody>{edges.map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody></table>
            </div>
          </div>
          <h3>The hardest workflow, and how I verify it</h3>
          <p>The hardest part is not drawing the grid; it is making sure every number is right after any sequence of edits, pastes, fills, renames, deletes and undos. Four checks, all in the repository:</p>
          <ol className="dense">
            <li><b>An outside oracle.</b> A separate agent wrote {n.oracle?.cases} formula cases from the spec before the engine first ran; LibreOffice Calc computed the expected values. Result: {n.oracle?.matched}/{n.oracle?.cases} match (<a href={src('tests/oracle.test.ts')}>oracle.test.ts</a>).</li>
            <li><b>Incremental equals full.</b> After each of {n.edits} real edits, every formula value is compared with a from-scratch recomputation: {n.mismatches} mismatches (<a href={src('tests/bench.test.ts')}>bench.test.ts</a>).</li>
            <li><b>Shortcut equals slow path.</b> 300 random grids check that the SUMIF hash index gives the same answer as the plain scan.</li>
            <li><b>Hostile input.</b> Malformed formulas, long chains, cycles and sheet operations, each with a time limit (<a href={src('tests/engine.test.ts')}>engine.test.ts</a>). {n.tests?.passed} tests pass in total.</li>
          </ol>
        </section>

        <section id="plan">
          <h2>5 · The 72-hour plan, for whatever product is revealed</h2>
          <ol className="timeline">
            <li><b>H0–3 · Dissect.</b> Use the product for an hour with a timer. Write the screen inventory and the 6 behaviours that make it feel like itself (as in section 1). Screenshot every state at 1440 and 390 px; measure spacing, type and colour from the screenshots by eye. No scraping, no copied CSS, no target assets.</li>
            <li><b>H3–6 · Skeleton live.</b> Tokens file, routes, static HTML shell, empty components, deployed. From hour 6 every change is on the live URL.</li>
            <li><b>H6–30 · Core workflows</b>, in the order a first-time user meets them. Each one finished with its empty, loading and error states before the next starts.</li>
            <li><b>H30–44 · State and persistence.</b> Command log with undo, local-first saving, reload and two-tab behaviour, keyboard shortcuts.</li>
            <li><b>H44–56 · Parity pass.</b> Overlay my screenshots on the reference at 1440 and 390 px and fix the differences in order of size.</li>
            <li><b>H56–66 · Break it.</b> 30 hostile inputs (empty, huge, unicode, double-click, slow network, storage full, second tab), keyboard-only run, phone run. Every bug found becomes a test.</li>
            <li><b>H66–72 · Freeze.</b> No features. README, walkthrough video, submit with 2 hours to spare.</li>
          </ol>
          <p>Cut order if time runs short: rarely used menus first, visual parity on secondary screens second; the six core behaviours and persistence are never cut.</p>
        </section>

        <section id="stack">
          <h2>6 · Stack and roles</h2>
          <div className="two">
            <div>
              <h3>Stack</h3>
              <ul className="dense">
                <li><b>React 19 + TypeScript + Vite.</b> Fast reloads, typed models, small output. No UI kit (the rules forbid templates, and kits fight pixel parity). Hand-written CSS with tokens as custom properties.</li>
                <li><b>Engine in plain TypeScript</b>, outside React, so it is testable in Node and could move to a Web Worker.</li>
                <li><b>Vitest</b> for engine and command tests, a LibreOffice oracle for formula semantics, the browser for interaction checks.</li>
                <li><b>Fly.io</b> static deploy: one small machine, cold start shows the HTML shell first.</li>
                <li>Icons: Lucide (open source, ISC licence), credited.</li>
              </ul>
            </div>
            <div>
              <h3>Roles (solo entry)</h3>
              <p>I enter alone and work with AI coding agents. I split the build into two streams with a fixed contract between them, the way a squad of two would:</p>
              <ul className="dense">
                <li><b>System logic</b>: models, engine, commands, persistence, tests. Owns <code>src/engine</code> and <code>src/state</code>.</li>
                <li><b>Frontend craft</b>: layout, tokens, components, touch and keyboard, parity pass. Owns <code>src/ui</code> and CSS.</li>
                <li><b>Me</b>: the product decisions, the behaviour list, reviewing every change, the break-it sessions and the final cut.</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="proof">
          <h2>7 · Shipped proof</h2>
          <ul className="proof">
            <li><a href={LIVE}><b>Sheets, rebuilt</b></a> (this entry): live spreadsheet, engine and interface from scratch. <a href={REPO}>Repository with full history</a>.</li>
            <li><a href="https://hk-cloud9.fly.dev"><b>Fearless Forecast</b></a>: predicts the next ban or pick in a League of Legends Fearless series; 54.7% top-5 accuracy against 45.5% for the best simple ranking on 9,032 held-out 2026 actions. <a href="https://github.com/ToukoUrsin/fearless-forecast">Repository</a>.</li>
            <li><a href="https://hk-qnx.fly.dev"><b>SteadyBeat</b></a>: a four-bed ECG central station on QNX 8.0 that you can crash from a web page; the system restarts the part and no beat is lost. <a href="https://github.com/ToukoUrsin/steadybeat">Repository</a>.</li>
          </ul>
          <p>I have 14 hackathon wins, including 2nd overall at Junction 2026.</p>
        </section>

        <section id="limits">
          <h2>8 · Limits, and how this was made</h2>
          <p><b>Not in the proof yet</b> (each is a planned item, not a hidden gap): inserting or deleting rows and columns, dates and times, sorting and filters, charts, merged cells, frozen panes, row resizing, real-time collaboration, sharing and accounts, and more than the {n.functions} functions listed in the function menu. Sheets beyond 65,536 rows or 1,024 columns are refused.</p>
          <p><b>AI disclosure.</b> Built by Touko Ursin with AI agents (Claude, by Anthropic, used through Claude Code). The agents wrote most of the code and tests under my direction; a separate agent wrote the oracle test cases without seeing the engine. I chose the reference, the behaviours, the architecture and the checks, and reviewed the result. No third-party template or UI kit was used; open-source dependencies are React, Vite, Vitest and Lucide icons.</p>
          <p><b>Data.</b> {n.dataset.source}. Values unchanged; the formulas on top are mine.</p>
        </section>
        <footer className="doc-foot">Clone Hackathon build by Touko Ursin · not affiliated with Google · Google Sheets is a trademark of Google LLC · MIT licence · numbers generated {n.generatedAt.slice(0, 10)}</footer>
      </main>
    </div>
  );
}
