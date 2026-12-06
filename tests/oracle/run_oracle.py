"""Computes expected values for tests/oracle/cases.json with LibreOffice Calc (independent oracle).
Usage: python3 tests/oracle/run_oracle.py  -> writes tests/oracle/expected.json
Needs: soffice (LibreOffice) and openpyxl."""
import csv, glob, json, os, re, shutil, subprocess, sys, tempfile
from openpyxl import Workbook

HERE = os.path.dirname(os.path.abspath(__file__))
cases = json.load(open(os.path.join(HERE, 'cases.json')))
tmp = tempfile.mkdtemp(prefix='oracle-')
out = os.path.join(tmp, 'out'); os.makedirs(out)

def a1(ref):
    m = re.match(r'^([A-Z]+)([0-9]+)$', ref)
    return m.group(1), int(m.group(2))

files = []
for case in cases:
    wb = Workbook(); wb.remove(wb.active)
    for name, cells in case['sheets'].items():
        ws = wb.create_sheet(name)
        for ref, raw in cells.items():
            ws[ref] = raw
    p = os.path.join(tmp, case['id'] + '.xlsx'); wb.save(p); files.append(p)

flt = 'csv:Text - txt - csv (StarCalc):44,34,UTF8,1,,0,false,true,false,false,false,-1'
for i in range(0, len(files), 40):
    subprocess.run(['soffice', '--headless', '--norestore', '--convert-to', flt, '--outdir', out] + files[i:i+40], check=True, capture_output=True, timeout=600)

def read_sheet(case_id, sheet, multi):
    cands = [os.path.join(out, case_id + '-' + sheet + '.csv'), os.path.join(out, case_id + '.csv')]
    for c in cands:
        if os.path.exists(c):
            return list(csv.reader(open(c, encoding='utf-8')))
    return None

def norm(s):
    if s is None: return None
    if s == '': return None
    if s.startswith('Err:522') or s.startswith('Err:523'): return {'error': 'CIRCULAR'}
    if s.startswith('#') or s.startswith('Err:'): return {'error': s}
    if s in ('TRUE', 'FALSE'): return s == 'TRUE'
    try:
        return float(s)
    except ValueError:
        return s

expected = {}
for case in cases:
    multi = len(case['sheets']) > 1
    vals = []
    for sheet, ref in case['check']:
        rows = read_sheet(case['id'], sheet, multi)
        col, row = a1(ref)
        ci = 0
        for ch in col: ci = ci * 26 + (ord(ch) - 64)
        ci -= 1
        v = None
        if rows is not None and row - 1 < len(rows) and ci < len(rows[row - 1]):
            v = rows[row - 1][ci]
        vals.append(norm(v))
    expected[case['id']] = vals
json.dump(expected, open(os.path.join(HERE, 'expected.json'), 'w'), indent=1)
ver = subprocess.run(['soffice', '--version'], capture_output=True, text=True).stdout.strip()
json.dump({'oracle': ver, 'cases': len(cases)}, open(os.path.join(HERE, 'oracle-meta.json'), 'w'), indent=1)
shutil.rmtree(tmp)
print('ok', len(expected), ver)
