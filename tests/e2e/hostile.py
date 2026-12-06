"""Hostile-edit suite for the slide editor's text model.

Runs the same cases in Chromium, WebKit and Firefox:
    python3 tests/e2e/hostile.py <built app dir> <engine> [out.json]
Each case drives the real page with real key presses where the engine allows it. IME composition
is driven with composition events in every engine, and additionally with the real CDP IME in Chromium.
"""
import sys, json, time, asyncio, subprocess, socket, os
from playwright.async_api import async_playwright

APP, ENGINE = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else None

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

TEXT = "(() => { const s = window.__slides; const e = s.el(s.editing ? s.editing.id : [...s.sel][0]); return e ? e.paras.map(p => p.map(r => r.t).join('')).join('\\n') : null; })()"
RUNS = "(() => { const s = window.__slides; const e = s.el(s.editing ? s.editing.id : [...s.sel][0]); return e ? e.paras : null; })()"

async def fresh(pg, base):
    await pg.goto(base + '/', wait_until='load')
    await pg.wait_for_function('window.__slides && window.__slides.mode === "ready"')
    await pg.evaluate('window.__slides.newDeck()')
    await pg.wait_for_timeout(150)

async def edit_box(pg, index=0, select_all=True):
    el = pg.locator('.stage .slide .el.text').nth(index)
    b = await el.bounding_box()
    await pg.mouse.click(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
    await pg.mouse.click(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
    await pg.wait_for_function('!!window.__slides.editing')
    await pg.wait_for_timeout(60)
    if select_all:
        await pg.keyboard.press('ControlOrMeta+a')

async def text(pg): return await pg.evaluate(TEXT)
async def runs(pg): return await pg.evaluate(RUNS)

# REAL_CLIPBOARD: put the data on the engine's own clipboard with a trusted Ctrl+C (a capture listener fills it),
# then paste with a trusted Ctrl+V. Firefox ignores clipboardData on synthetic ClipboardEvents, so it always uses this path.
REAL_CLIPBOARD = ENGINE == 'firefox' or os.environ.get('REAL_CLIPBOARD') == '1'
MOD = 'Meta' if sys.platform == 'darwin' else 'Control'

async def paste(pg, plain=None, html=None):
    if REAL_CLIPBOARD:
        await pg.evaluate("""([plain, html]) => addEventListener('copy', (e) => {
            e.stopImmediatePropagation(); e.preventDefault();
            if (plain !== null) e.clipboardData.setData('text/plain', plain);
            if (html !== null) e.clipboardData.setData('text/html', html);
        }, { capture: true, once: true })""", [plain, html])
        await pg.keyboard.press(MOD + '+c')
        await pg.keyboard.press(MOD + '+v')
        await pg.wait_for_timeout(80)
        return
    await pg.evaluate("""([plain, html]) => {
        const dt = new DataTransfer();
        if (plain !== null) dt.setData('text/plain', plain);
        if (html !== null) dt.setData('text/html', html);
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        document.querySelector('textarea.ime').dispatchEvent(ev);
    }""", [plain, html])
    await pg.wait_for_timeout(50)

async def compose(pg, steps, final):
    await pg.evaluate("""([steps, final]) => {
        const t = document.querySelector('textarea.ime');
        t.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true }));
        for (const s of steps) {
            t.dispatchEvent(new CompositionEvent('compositionupdate', { data: s, bubbles: true }));
            t.value = s;
            t.dispatchEvent(new InputEvent('input', { data: s, inputType: 'insertCompositionText', isComposing: true, bubbles: true }));
        }
        t.dispatchEvent(new CompositionEvent('compositionend', { data: final, bubbles: true }));
        t.value = final;
        t.dispatchEvent(new InputEvent('input', { data: final, inputType: 'insertFromComposition', bubbles: true }));
    }""", [steps, final])
    await pg.wait_for_timeout(60)


# the drawn frame of a text box and what its paragraphs need: paragraphs must not overlap, and the frame must
# hold them unless it already reaches the bottom of the slide
FIT = """(id) => { const s = window.__slides, e = s.el(id);
    const el = document.querySelector('.stage .slide .el[data-id="' + id + '"]'), ps = [...el.querySelectorAll('.tx > p')].map(p => p.getBoundingClientRect());
    const st = document.querySelector('.stage .slide').getBoundingClientRect(), k = st.height / 540, fr = el.getBoundingClientRect();
    let overlap = 0; for (let i = 1; i < ps.length; i++) overlap = Math.max(overlap, ps[i - 1].bottom - ps[i].top);
    return { h: e.h, y: e.y, overlap: overlap / k, spill: (ps.length ? ps[ps.length - 1].bottom + 8 * k - fr.bottom : 0) / k, atBottom: e.y + e.h >= 539 }; }"""
def fits(f): return f['overlap'] < 0.5 and (f['spill'] < 1.5 or f['atBottom'])

CASES = []
def case(fn): CASES.append(fn); return fn

@case
async def select_all_then_type(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('Hello world')
    assert await text(pg) == 'Hello world', await text(pg)

@case
async def ime_composition_events(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('A ')
    await compose(pg, ['に', 'にほ', 'にほん'], '日本')
    await pg.keyboard.type(' B')
    assert await text(pg) == 'A 日本 B', await text(pg)
    assert await pg.evaluate('window.__slides.editing.compose') is None

@case
async def ime_composition_replaces_selection(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('abcdef')
    for _ in range(3): await pg.keyboard.press('Shift+ArrowLeft')
    await compose(pg, ['か', 'かん'], '漢')
    assert await text(pg) == 'abc漢', await text(pg)

@case
async def ime_real_cdp(pg, base):
    if ENGINE != 'chromium':
        return 'skip: CDP IME exists only in Chromium'
    await fresh(pg, base); await edit_box(pg)
    cdp = await pg.context.new_cdp_session(pg)
    await cdp.send('Input.imeSetComposition', {'text': 'に', 'selectionStart': 1, 'selectionEnd': 1})
    await cdp.send('Input.imeSetComposition', {'text': 'にほん', 'selectionStart': 3, 'selectionEnd': 3})
    shown = await pg.locator('.stage .slide .el.text').nth(0).inner_text()
    assert 'にほん' in shown, shown
    await cdp.send('Input.insertText', {'text': '日本'})
    await pg.wait_for_timeout(80)
    assert await text(pg) == '日本', await text(pg)

@case
async def rich_html_paste_is_sanitised(pg, base):
    await fresh(pg, base); await edit_box(pg)
    html = '<meta charset="utf-8"><style>p{color:red}</style><p><b>Bold</b> and <i>it</i><span style="font-weight:700">S</span><script>window.__pwned=1</script><img src=x onerror="window.__pwned=2"></p><div>Two</div>'
    await paste(pg, 'Bold and itS\nTwo', html)
    await pg.wait_for_timeout(200)
    assert await text(pg) == 'Bold and itS\nTwo', repr(await text(pg))
    r = await runs(pg)
    assert r[0][0] == {'t': 'Bold', 'b': True}, r
    assert any(x.get('i') and x['t'] == 'it' for x in r[0]), r
    assert any(x.get('b') and x['t'] == 'S' for x in r[0]), r
    assert await pg.evaluate('window.__pwned === undefined')

@case
async def paste_10000_chars(pg, base):
    await fresh(pg, base); await edit_box(pg)
    big = ('Lorem ipsum dolor sit amet, ' * 400)[:10000]
    t0 = time.time()
    await paste(pg, big, None)
    await pg.wait_for_function('window.__slides.flat().s.length === 10000', timeout=5000)
    dt = time.time() - t0
    await pg.keyboard.type('!')
    assert len(await text(pg)) == 10001
    assert dt < 2.0, dt
    return 'pasted in %.0f ms' % (dt * 1000)

@case
async def paste_over_limit_is_refused(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('keep me')
    await paste(pg, 'x' * 120000, None)
    assert await text(pg) == 'keep me', 'should refuse: %d chars' % len(await text(pg))
    assert 'up to 100,000' in (await pg.locator('.s-toast').inner_text())

@case
async def paste_over_limit_without_editing(pg, base):
    # a box selected but not in edit mode: the paste would make a new text box, and the same cap applies
    await fresh(pg, base)
    n0 = await pg.evaluate('window.__slides.slide.els.length')
    await pg.evaluate("window.__slides.select([window.__slides.slide.els.filter(e => e.type === 'text')[1].id])")
    await pg.wait_for_function('window.__slides.sel.size === 1 && !window.__slides.editing')
    await paste(pg, 'y' * 150000, None)
    await pg.wait_for_timeout(100)
    assert await pg.evaluate('window.__slides.slide.els.length') == n0, 'a box was added'
    assert 'up to 100,000' in (await pg.locator('.s-toast').inner_text())

@case
async def box_grows_to_fit_pasted_text(pg, base):
    await fresh(pg, base); await edit_box(pg, 1)
    h0 = await pg.evaluate('window.__slides.el(window.__slides.editing.id).h')
    await paste(pg, '\n'.join('Line %d of a long paste' % i for i in range(14)), None)
    await pg.wait_for_timeout(120)
    f = await pg.evaluate(FIT, await pg.evaluate('window.__slides.editing.id'))
    h1 = f['h']
    assert h1 > h0 and fits(f), (h0, f)
    await pg.keyboard.press(MOD + '+z')
    await pg.wait_for_timeout(60)
    return 'grew %d -> %d px' % (h0, h1)

@case
async def wrapped_paragraph_then_enter_does_not_overlap(pg, base):
    # a paragraph that wraps, then Enter and more typing: the next paragraph starts below the wrapped lines
    await fresh(pg, base); await edit_box(pg, 1)
    await pg.keyboard.type('This subtitle is long enough to wrap onto a second and a third line inside its box. ' * 2)
    await pg.keyboard.press('Enter')
    await pg.keyboard.type('Second paragraph')
    await pg.wait_for_timeout(120)
    f = await pg.evaluate(FIT, await pg.evaluate('window.__slides.editing.id'))
    assert fits(f), f
    return 'box %d px, overlap %.1f px' % (f['h'], f['overlap'])

@case
async def paste_onto_slide_makes_a_box_that_fits(pg, base):
    # nothing in edit mode: pasted text becomes a new text box sized to the text
    await fresh(pg, base)
    await pg.evaluate('window.__slides.select([])')
    await paste(pg, ' '.join('Pasted sentence number %d goes here.' % i for i in range(30)), None)
    await pg.wait_for_timeout(250)
    e = await pg.evaluate("(() => { const a = window.__slides.slide.els; return a[a.length - 1]; })()")
    assert e['type'] == 'text', e['type']
    f = await pg.evaluate(FIT, e['id'])
    assert fits(f) and f['h'] > 48, f
    return 'new box %d px tall' % f['h']

@case
async def draw_rectangle_by_drag(pg, base):
    await fresh(pg, base)
    n0 = await pg.evaluate('window.__slides.slide.els.length')
    await pg.locator('button[aria-label^="Rectangle"]').click()
    st = await pg.locator('.stage .slide').bounding_box(); k = st['width'] / 960
    at = lambda x, y: (st['x'] + x * k, st['y'] + y * k)
    await pg.mouse.move(*at(100, 360)); await pg.mouse.down()
    for i in range(1, 11): await pg.mouse.move(*at(100 + 20 * i, 360 + 12 * i))
    await pg.mouse.up(); await pg.wait_for_timeout(80)
    e = await pg.evaluate("(() => { const a = window.__slides.slide.els; return a[a.length - 1]; })()")
    assert await pg.evaluate('window.__slides.slide.els.length') == n0 + 1
    assert e['type'] == 'rect' and abs(e['x'] - 100) <= 2 and abs(e['y'] - 360) <= 2 and abs(e['w'] - 200) <= 3 and abs(e['h'] - 120) <= 3, e
    assert await pg.evaluate('window.__slides.drawTool') is None, 'tool still armed'
    return 'drew %dx%d at %d,%d' % (e['w'], e['h'], e['x'], e['y'])

@case
async def placeholders_show_only_while_empty(pg, base):
    await fresh(pg, base)
    ph = pg.locator('.stage .slide .el.text').nth(0).locator('.tx-ph')
    assert await ph.is_visible(), 'no placeholder on an empty title'
    await edit_box(pg, 0, select_all=False)
    await pg.keyboard.type('Plan')
    await pg.wait_for_timeout(60)
    assert await ph.count() == 0, 'placeholder still drawn after typing'
    model = await pg.evaluate("window.__slides.slide.els[0].paras.map(p=>p.map(r=>r.t).join('')).join('')")
    assert model == 'Plan', model
    await pg.keyboard.press('Escape')
    shown = await pg.locator('.filmstrip .tx-ph, .thumbs .tx-ph').evaluate_all('a => a.filter(e => e.offsetParent).length')
    assert shown == 0, 'placeholder visible in the filmstrip'
    return 'hint shown while empty, gone after typing, model has only typed text'

@case
async def text_tool_click_places_a_box_there(pg, base):
    await fresh(pg, base)
    n0 = await pg.evaluate('window.__slides.slide.els.length')
    await pg.locator('button[aria-label^="Text box"]').click()
    st = await pg.locator('.stage .slide').bounding_box(); k = st['width'] / 960
    await pg.mouse.click(st['x'] + 120 * k, st['y'] + 420 * k)
    await pg.wait_for_function('!!window.__slides.editing')
    await pg.keyboard.type('Here')
    e = await pg.evaluate("(() => { const a = window.__slides.slide.els; return a[a.length - 1]; })()")
    assert await pg.evaluate('window.__slides.slide.els.length') == n0 + 1
    assert e['type'] == 'text' and abs(e['x'] - 120) <= 2 and abs(e['y'] - 400) <= 2, e
    assert await text(pg) == 'Here'
    assert await pg.evaluate('window.__slides.drawTool') is None, 'tool still armed'
    return 'box at %d,%d holds the typed text' % (e['x'], e['y'])

@case
async def sheet_edit_survives_an_instant_reload(pg, base):
    # the IndexedDB write of the whole workbook can still be running when the page goes; the edit must survive
    pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    await pg.goto(base + '/sheets', wait_until='load')
    await pg.wait_for_selector('.namebox'); await pg.wait_for_timeout(400)
    tag = 'reload-%d' % (time.time() * 1000 % 100000)
    await pg.locator('.namebox').fill('Z900'); await pg.locator('.namebox').press('Enter'); await pg.wait_for_timeout(150)
    await pg.keyboard.type(tag); await pg.keyboard.press('Enter')
    await pg.evaluate('location.reload()')
    await pg.wait_for_selector('.namebox'); await pg.wait_for_timeout(600)
    await pg.locator('.namebox').fill('Z900'); await pg.locator('.namebox').press('Enter'); await pg.wait_for_timeout(150)
    await pg.wait_for_timeout(100)
    v = await pg.locator('.barinput input').first.input_value()
    assert v == tag, 'after reload Z900 = %r' % v
    await pg.keyboard.press('Delete'); await pg.wait_for_timeout(700)
    return 'Z900 kept %s through a reload right after Enter' % tag

@case
async def back_after_first_edit_returns_to_original(pg, base):
    await pg.goto(base + '/', wait_until='load')
    await pg.wait_for_function('window.__slides && window.__slides.mode === "ready"')
    await edit_box(pg, 2, select_all=False)
    await pg.keyboard.press('End'); await pg.keyboard.type(' x')
    await pg.wait_for_function('location.pathname.startsWith("/d/")')
    await pg.keyboard.press('Escape'); await pg.wait_for_timeout(500)
    await pg.go_back()
    await pg.wait_for_function('location.pathname === "/" && window.__slides && window.__slides.mode === "ready" && window.__slides.isOriginal', timeout=10000)

@case
async def esc_closes_shortcuts_dialog(pg, base):
    await fresh(pg, base)
    await pg.locator('.stage').click(position={'x': 5, 'y': 5})
    await pg.keyboard.press(MOD + '+/')
    await pg.wait_for_selector('.dlg[aria-labelledby="sc-h"]')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(60)
    assert await pg.locator('.dlg').count() == 0, 'dialog still open'

@case
async def emoji_zwj_moves_as_one(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('a')
    await pg.keyboard.insert_text('👩‍👩‍👧🇫🇮')
    await pg.keyboard.type('b')
    await pg.keyboard.press('ArrowLeft')
    await pg.keyboard.press('Backspace')
    assert await text(pg) == 'a👩‍👩‍👧b', await text(pg)
    await pg.keyboard.press('Backspace')
    assert await text(pg) == 'ab', await text(pg)

@case
async def rtl_text(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.insert_text('שלום עולם')
    await pg.keyboard.press('Enter')
    await pg.keyboard.insert_text('مرحبا')
    assert await text(pg) == 'שלום עולם\nمرحبا', await text(pg)
    dirs = await pg.evaluate("[...document.querySelectorAll('.stage .slide .el.text')[0].querySelectorAll('p')].map(p => getComputedStyle(p).direction)")
    assert dirs == ['rtl', 'rtl'], dirs
    assert await pg.locator('.caret').count() == 1

@case
async def delete_across_runs(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await paste(pg, 'AAABBBCCC', '<b>AAA</b>BBB<i>CCC</i>')
    await pg.keyboard.press('ControlOrMeta+Home') if ENGINE != 'webkit' else None
    await pg.evaluate('window.__slides.caret(1, 7)')
    await pg.keyboard.press('Delete')
    r = await runs(pg)
    assert r == [[{'t': 'A', 'b': True}, {'t': 'CC', 'i': True}]], r

@case
async def bold_with_caret_then_type(pg, base):
    await fresh(pg, base); await edit_box(pg, 1)  # the plain subtitle box
    await pg.keyboard.type('plain ')
    await pg.keyboard.press('ControlOrMeta+b')
    await pg.keyboard.type('bold')
    r = await runs(pg)
    assert r == [[{'t': 'plain '}, {'t': 'bold', 'b': True}]], r

@case
async def enter_and_backspace_join(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('one')
    await pg.keyboard.press('Enter')
    await pg.keyboard.type('two')
    assert await text(pg) == 'one\ntwo'
    for _ in range(3): await pg.keyboard.press('ArrowLeft')
    await pg.keyboard.press('Backspace')
    assert await text(pg) == 'onetwo', await text(pg)

@case
async def arrow_up_down_between_lines(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('first line')
    await pg.keyboard.press('Enter')
    await pg.keyboard.type('second')
    await pg.keyboard.press('ArrowUp')
    await pg.keyboard.type('X')
    t = await text(pg)
    assert t.startswith('first') and 'X' in t.split('\n')[0], t
    await pg.keyboard.press('ArrowDown')
    await pg.keyboard.type('Y')
    assert 'Y' in (await text(pg)).split('\n')[1], await text(pg)

@case
async def word_jump_and_word_delete(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('alpha beta gamma')
    mod = 'Alt' if ENGINE == 'webkit' and sys.platform == 'darwin' else 'Control'
    await pg.keyboard.press(mod + '+ArrowLeft')
    await pg.keyboard.press(mod + '+Backspace')
    assert await text(pg) == 'alpha gamma', await text(pg)

@case
async def undo_across_slides(pg, base):
    await fresh(pg, base)
    await edit_box(pg); await pg.keyboard.type('S1'); await pg.keyboard.press('Escape')
    await pg.evaluate('window.__slides.addSlide()')
    await pg.wait_for_timeout(100)
    await edit_box(pg); await pg.keyboard.type('S2'); await pg.keyboard.press('Escape')
    await pg.mouse.click(5, 300)  # leave everything
    await pg.keyboard.press('Escape')
    labels = await pg.evaluate('window.__slides.undoStack.map(e => e.label + "@" + e.cur)')
    assert labels == ['Typing@0', 'New slide@0', 'Typing@1'], labels
    await pg.keyboard.press('ControlOrMeta+z')
    assert await pg.evaluate('window.__slides.cur') == 1, 'cur after undo 1'
    await pg.keyboard.press('ControlOrMeta+z')  # adding slide 2
    assert await pg.evaluate('window.__slides.deck.slides.length') == 1, 'slides after undo 2'
    await pg.keyboard.press('ControlOrMeta+z')
    t = await pg.evaluate("window.__slides.deck.slides[0].els[0].paras.map(p=>p.map(r=>r.t).join('')).join('\\n')")
    assert 'S1' not in t, t
    await pg.keyboard.press('ControlOrMeta+y')
    t = await pg.evaluate("window.__slides.deck.slides[0].els[0].paras.map(p=>p.map(r=>r.t).join('')).join('\\n')")
    assert t == 'S1', t

@case
async def copy_keeps_marks(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await paste(pg, 'xBOLDy', 'x<b>BOLD</b>y')
    await pg.evaluate('window.__slides.caret(1, 5)')
    if REAL_CLIPBOARD:
        await pg.keyboard.press(MOD + '+c')
        await pg.evaluate("""() => addEventListener('paste', (e) => { e.stopImmediatePropagation(); e.preventDefault();
            window.__got = [e.clipboardData.getData('text/plain'), e.clipboardData.getData('text/html')]; }, { capture: true, once: true })""")
        await pg.keyboard.press(MOD + '+v')
        await pg.wait_for_timeout(80)
        got = await pg.evaluate('window.__got || ["", ""]')
        assert got[0] == 'BOLD' and '<b>BOLD</b>' in got[1], got
        return 'real clipboard'
    got = await pg.evaluate("""() => { const dt = new DataTransfer(); const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true });
        document.querySelector('textarea.ime').dispatchEvent(ev); return [dt.getData('text/plain'), dt.getData('text/html')]; }""")
    assert got[0] == 'BOLD' and '<b>BOLD</b>' in got[1], got

@case
async def empty_new_text_box_disappears(pg, base):
    await fresh(pg, base)
    n0 = await pg.evaluate('window.__slides.slide.els.length')
    await pg.evaluate('window.__slides.addText()')
    await pg.wait_for_timeout(80)
    await pg.keyboard.press('Escape')
    assert await pg.evaluate('window.__slides.slide.els.length') == n0

@case
async def click_places_caret_and_drag_selects(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('click here please')
    await pg.keyboard.press('Escape')
    el = pg.locator('.stage .slide .el.text').nth(0)
    span = el.locator('span').first
    b = await span.bounding_box()
    await pg.mouse.dblclick(b['x'] + 2, b['y'] + b['height'] / 2)
    await pg.wait_for_timeout(120)
    e = await pg.evaluate('window.__slides.editing')
    assert e and e['a'] <= 1, e
    await pg.mouse.down(); await pg.mouse.move(b['x'] + b['width'] - 2, b['y'] + b['height'] / 2, steps=5); await pg.mouse.up()
    e = await pg.evaluate('window.__slides.editing')
    assert abs(e['f'] - e['a']) >= 15, e

@case
async def persists_after_reload(pg, base):
    await fresh(pg, base); await edit_box(pg)
    await pg.keyboard.type('saved?')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(700)
    assert '/d/' in pg.url, pg.url
    await pg.reload(wait_until='load')
    await pg.wait_for_function('window.__slides && window.__slides.mode === "ready"')
    t = await pg.evaluate("window.__slides.deck.slides[0].els[0].paras.map(p=>p.map(r=>r.t).join('')).join('')")
    assert t == 'saved?', t

async def main():
    port = free_port()
    # APP is a built directory served locally, or the URL of a live deploy
    srv = subprocess.Popen(['true']) if APP.startswith('http') else subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'spa.py'), APP, str(port)])
    base = APP.rstrip('/') if APP.startswith('http') else 'http://127.0.0.1:%d' % port
    time.sleep(0.6)
    results = []
    try:
        async with async_playwright() as p:
            br = await getattr(p, ENGINE).launch()
            for fn in CASES:
                ctx = await br.new_context(viewport={'width': 1280, 'height': 800})
                pg = await ctx.new_page()
                errs = []
                pg.on('pageerror', lambda e: errs.append(str(e)))
                pg.on('console', lambda m: errs.append('console error: ' + m.text) if m.type == 'error' else None)
                t0 = time.time()
                try:
                    note = await asyncio.wait_for(fn(pg, base), 30)
                    ok = not errs
                    results.append({'case': fn.__name__, 'ok': ok and not (isinstance(note, str) and note.startswith('skip')), 'skip': isinstance(note, str) and note.startswith('skip'), 'note': note or ('; '.join(errs) if errs else ''), 'ms': round((time.time() - t0) * 1000)})
                except Exception as e:
                    results.append({'case': fn.__name__, 'ok': False, 'skip': False, 'note': (type(e).__name__ + ': ' + str(e))[:300], 'ms': round((time.time() - t0) * 1000)})
                await ctx.close()
            ver = br.version
            await br.close()
    finally:
        srv.kill()
    ran = [r for r in results if not r['skip']]
    summary = {'engine': ENGINE, 'version': ver, 'passed': sum(r['ok'] for r in ran), 'total': len(ran), 'skipped': len(results) - len(ran), 'results': results}
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    if OUT:
        with open(OUT, 'w') as f: json.dump(summary, f, ensure_ascii=False, indent=1)
    sys.exit(0 if summary['passed'] == summary['total'] else 1)

asyncio.run(main())
