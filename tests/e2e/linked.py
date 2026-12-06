"""Linked chart, end to end: edit the Compare sheet through the Sheets UI, press Update in the deck, read the bars.

    python3 tests/e2e/linked.py <built app dir> [edits=30] [out.json]
Oracle: the per-person values computed straight from public/data/co2.json (round(CO2 * 1e6 / population, 2)),
independent of the formula engine. Every bar's value in the rendered SVG must match it, the bar heights must be
proportional to the values, and a country with no rows must give no bars.
"""
import sys, json, time, random, asyncio, subprocess, socket, os, re
from playwright.async_api import async_playwright

APP = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 30; OUT = sys.argv[3] if len(sys.argv) > 3 else None
if APP.startswith('http'):
    import urllib.request
    data = json.load(urllib.request.urlopen(APP.rstrip('/') + '/data/co2.json'))
else:
    data = json.load(open(os.path.join(APP, 'data', 'co2.json')))
oracle = {}
for c, iso, y, pop, co2 in data['rows']:
    oracle[(c, y)] = round(co2 * 1e6 / pop + 1e-12, 2) if pop else None
countries = sorted({r[0] for r in data['rows']})
rng = random.Random(20261206)

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

async def set_cell(sp, ref, value):
    nb = sp.locator('.namebox')
    await nb.click(); await nb.fill(ref); await nb.press('Enter')
    await sp.wait_for_timeout(80)
    await sp.keyboard.type(value); await sp.keyboard.press('Enter')

async def bars(dp):
    return await dp.evaluate("""() => [...document.querySelectorAll('.stage svg.chart rect')].filter(r => r.querySelector('title'))
        .map(r => ({ t: r.querySelector('title').textContent, h: +r.getAttribute('height'), y: +r.getAttribute('y') }))""")

async def main():
    port = free_port()
    # APP is a built directory served locally, or the URL of a live deploy
    srv = subprocess.Popen(['true']) if APP.startswith('http') else subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'spa.py'), APP, str(port)])
    base = APP.rstrip('/') if APP.startswith('http') else 'http://127.0.0.1:%d' % port; time.sleep(0.6)
    checks = []; mismatches = 0; t_all = time.time(); tcells = [0]
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); ctx = await br.new_context(viewport={'width': 1400, 'height': 900})
            errs = []
            dp = await ctx.new_page(); dp.on('pageerror', lambda e: errs.append(str(e))); dp.on('console', lambda m: errs.append('console error: ' + m.text) if m.type == 'error' else None)
            await dp.goto(base + '/#slide=9', wait_until='load')
            await dp.wait_for_function('window.__slides && window.__slides.mode === "ready" && document.querySelectorAll(".stage svg.chart rect title").length > 0', timeout=20000)
            sp = await ctx.new_page(); sp.on('pageerror', lambda e: errs.append(str(e))); sp.on('console', lambda m: errs.append('console error: ' + m.text) if m.type == 'error' else None)
            await sp.goto(base + '/sheets', wait_until='load')
            await sp.wait_for_selector('.namebox', timeout=20000); await sp.wait_for_timeout(1500)
            pair = ['Finland', 'India']
            for k in range(N):
                col = k % 2
                name = 'Atlantis' if k % 10 == 7 else rng.choice(countries)
                pair[col] = name
                await sp.bring_to_front()
                await set_cell(sp, 'Compare!' + 'BC'[col] + '2', name)
                await sp.wait_for_timeout(700)  # the sheet saves 250 ms after the last edit
                await dp.bring_to_front()
                await dp.evaluate('window.dispatchEvent(new Event("focus"))')
                await dp.wait_for_function('window.__slides.staleCount() > 0', timeout=8000)
                for _ in range(4):  # one Update chip per linked object (the chart and the table)
                    if await dp.evaluate('window.__slides.staleCount()') == 0: break
                    await dp.locator('.linked-badge').first.click()
                    await dp.wait_for_timeout(80)
                await dp.wait_for_function('window.__slides.staleCount() === 0', timeout=8000)
                await dp.wait_for_timeout(60)
                got = await bars(dp)
                bad = []
                seen = set()
                ratios = []
                for b in got:
                    m = re.match(r'^(\d{4}) · (.*) t/person: (-?[\d.e+-]+)$', b['t'])
                    if not m: bad.append('unparsed ' + b['t']); continue
                    y, series, v = int(m.group(1)), m.group(2), float(m.group(3))
                    seen.add((series, y))
                    exp = oracle.get((series, y))
                    if exp is None or abs(exp - v) > 1e-9: bad.append('%s %d: shown %s, data %s' % (series, y, v, exp))
                    if v > 0: ratios.append(b['h'] / v)
                for c in pair:
                    for y in range(2000, 2026):
                        if (c, y) in oracle and oracle[(c, y)] is not None and (c, y) not in seen: bad.append('missing bar %s %d' % (c, y))
                # the linked table: years 2021-2025, both countries and the ratio, as the sheet displays them
                rows = await dp.evaluate("[...document.querySelectorAll('.stage table.ltable tbody tr')].map(tr => [...tr.children].map(td => td.textContent))")
                if len(rows) != 5: bad.append('table rows %d' % len(rows))
                for row in rows:
                    y = int(row[0]); vals = []
                    for c, cell in zip(pair, row[1:3]):
                        exp = oracle.get((c, y))
                        want = 'no data' if exp is None else '%.2f' % exp
                        if cell != want: bad.append('table %s %d: shown %s, data %s' % (c, y, cell, want))
                        vals.append(exp)
                    if all(v is not None for v in vals) and vals[1]:
                        r = round(vals[0] / vals[1] + 1e-12, 2)
                        if row[3] != '%.2f' % r: bad.append('table ratio %d: shown %s, data %.2f' % (y, row[3], r))
                    tcells[0] += 3
                if ratios and max(ratios) - min(ratios) > 1e-6 * max(ratios) + 1e-9: bad.append('heights not proportional')
                if len(set(pair)) == 2 and 'Atlantis' not in pair:
                    pass
                mismatches += len(bad)
                checks.append({'edit': k + 1, 'cell': 'BC'[col] + '2', 'value': name, 'bars': len(got), 'bad': bad[:5]})
            # one undo returns the chart to the previous snapshot
            before = await bars(dp)
            await dp.keyboard.press('Escape')
            for _ in range(2):  # the table's Update, then the chart's
                await dp.keyboard.press('ControlOrMeta+z'); await dp.wait_for_timeout(150)
            after = await bars(dp)
            undo_ok = [b['t'] for b in before] != [b['t'] for b in after] and await dp.evaluate('window.__slides.staleCount() === 2')
            await br.close()
    finally:
        srv.kill()
    out = {'edits': N, 'bars': sum(c['bars'] for c in checks), 'tableCells': tcells[0], 'mismatches': mismatches, 'undoRestores': undo_ok, 'pageErrors': errs, 'seconds': round(time.time() - t_all, 1), 'checks': checks}
    print(json.dumps(out, ensure_ascii=False, indent=1))
    if OUT: json.dump(out, open(OUT, 'w'), ensure_ascii=False, indent=1)
    sys.exit(0 if mismatches == 0 and undo_ok and not errs else 1)

asyncio.run(main())
