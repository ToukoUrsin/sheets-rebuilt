"""Folds the browser-suite results in tests/out into numbers.json (the same fields bench.test.ts writes),
without re-running the benchmark. Used after the PDF is re-measured on the build that shows the numbers."""
import json, os
root = os.path.join(os.path.dirname(__file__), '..', '..')
def rj(f):
    p = os.path.join(root, 'tests', 'out', f)
    return json.load(open(p)) if os.path.exists(p) else None
nice = {'chromium': 'Chromium', 'webkit': 'WebKit', 'firefox': 'Firefox'}
eng = [e for e in (rj('hostile-%s.json' % x) for x in ['chromium', 'webkit', 'firefox']) if e]
pdf, linked = rj('pdf.json'), rj('linked.json')
n = json.load(open(os.path.join(root, 'numbers.json')))
n['slides'] = {
    'suite': {'cases': max(len(e['results']) for e in eng), 'passed': sum(e['passed'] for e in eng), 'total': sum(e['total'] for e in eng), 'engines': [nice[e['engine']] + ' ' + str(e['version']).split('.')[0] for e in eng]} if eng else None,
    'pdf': {'words': pdf['words'], 'within1px': pdf['within1px'], 'unmatched': pdf['unmatched'], 'maxOff': pdf['maxDy']} if pdf else None,
    'linked': {'edits': linked['edits'], 'bars': linked['bars'], 'tableCells': linked.get('tableCells', 0), 'mismatches': linked['mismatches']} if linked else None,
}
n['slides'] = {k: v for k, v in n['slides'].items() if v is not None}
json.dump(n, open(os.path.join(root, 'numbers.json'), 'w'), indent=2, ensure_ascii=False); open(os.path.join(root, 'numbers.json'), 'a').write('\n')
print(json.dumps(n['slides']))
