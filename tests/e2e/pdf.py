"""PDF fidelity: every word of every text box, on screen vs in the exported PDF.

    python3 tests/e2e/pdf.py <built app dir> <out.pdf> [out.json]
Screen: word boxes from DOM ranges in the editor's own slide, in slide pixels (960x540).
PDF: the same deck printed by the browser's print path (what Export PDF uses), words read back with pdftotext -bbox.
A word counts as placed when its left edge and its vertical centre are both within 1 px of the screen.
"""
import sys, json, time, asyncio, subprocess, socket, os, re, html
from playwright.async_api import async_playwright

APP, PDF = sys.argv[1], sys.argv[2]; OUT = sys.argv[3] if len(sys.argv) > 3 else None

def norm(s):
    return re.sub(r'^[^\w]+|[^\w]+$', '', s.lower()) or s.lower()

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

WORDS_JS = r"""() => {
  const slide = document.querySelector('.stage .slide'); const sr = slide.getBoundingClientRect(); const k = sr.width / 960;
  const out = [];
  for (const el of slide.querySelectorAll('.el.text')) {
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const re = /\S+/g; let m;
      while ((m = re.exec(n.data))) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const rs = r.getClientRects(); if (!rs.length) continue;
        const a = rs[0];
        if (rs.length > 1) continue; // a word broken across lines: skip, the PDF splits it differently
        out.push({ w: m[0], x: (a.left - sr.left) / k, y: (a.top - sr.top) / k, x2: (a.right - sr.left) / k, y2: (a.bottom - sr.top) / k });
      }
    }
  }
  return out;
}"""

async def main():
    port = free_port()
    srv = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'spa.py'), APP, str(port)])
    base = 'http://127.0.0.1:%d' % port; time.sleep(0.6)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(); pg = await br.new_page(viewport={'width': 1600, 'height': 1000})
            await pg.goto(base + '/', wait_until='networkidle')
            await pg.wait_for_function('window.__slides && window.__slides.mode === "ready" && document.fonts.status === "loaded"')
            await pg.wait_for_timeout(800)
            n = await pg.evaluate('window.__slides.deck.slides.length')
            screen = []
            for i in range(n):
                await pg.evaluate('i => window.__slides.go(i)', i); await pg.wait_for_timeout(120)
                screen.append(await pg.evaluate(WORDS_JS))
            await pg.pdf(path=PDF, prefer_css_page_size=True, print_background=True)
            await br.close()
    finally:
        srv.kill()
    bbox = subprocess.run(['pdftotext', '-bbox', PDF, '-'], capture_output=True, text=True).stdout
    pages = []
    for pm in re.finditer(r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', bbox, re.S):
        sc = 960 / float(pm.group(1))
        ws = [{'w': html.unescape(m.group(5)), 'x': float(m.group(1)) * sc, 'y': float(m.group(2)) * sc, 'x2': float(m.group(3)) * sc, 'y2': float(m.group(4)) * sc}
              for m in re.finditer(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>', pm.group(3))]
        pages.append(ws)
    total = within = unmatched = 0; worst = []; maxd = 0.0
    for i, sw in enumerate(screen):
        pw = pages[i] if i < len(pages) else []
        used = set()
        for w in sw:
            total += 1
            cy = (w['y'] + w['y2']) / 2
            best = None
            for j, q in enumerate(pw):
                # case-blind (CSS text-transform), and pdftotext may split a word where the font changes (bold, italic)
                a, b = norm(q['w']), norm(w['w'])
                if j in used or not a or not (a == b or (len(a) >= 2 and b.startswith(a)) or (len(b) >= 2 and a.startswith(b))): continue
                d = max(abs(q['x'] - w['x']), abs((q['y'] + q['y2']) / 2 - cy))
                if best is None or d < best[0]: best = (d, j)
            if best is None or best[0] > 40: unmatched += 1; worst.append({'slide': i + 1, 'word': w['w'], 'd': None}); continue
            used.add(best[1]); maxd = max(maxd, best[0])
            if best[0] <= 1: within += 1
            else: worst.append({'slide': i + 1, 'word': w['w'], 'd': round(best[0], 2)})
    out = {'pages': len(pages), 'slides': len(screen), 'words': total, 'within1px': within, 'unmatched': unmatched, 'maxDy': round(maxd, 3), 'off': worst[:40]}
    print(json.dumps(out, ensure_ascii=False, indent=1))
    if OUT: json.dump(out, open(OUT, 'w'), ensure_ascii=False, indent=1)

asyncio.run(main())
