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

# Two exports of LibreOffice's own results: xlsx keeps value types (text "12" vs number 12);
# csv keeps LibreOffice's error codes (Err:522 = circular reference), which xlsx turns into #VALUE!.
outcsv = os.path.join(tmp, 'outcsv'); os.makedirs(outcsv)
for flt, d in (('xlsx:Calc MS Excel 2007 XML', out), ('csv:Text - txt - csv (StarCalc):44,34,UTF8,1,,0,false,true,false,false,false,-1', outcsv)):
    for i in range(0, len(files), 40):
        subprocess.run(['soffice', '--headless', '--norestore', '--convert-to', flt, '--outdir', d] + files[i:i+40], check=True, capture_output=True, timeout=600)

def csv_text(case_id, sheet, ref):
    for c in (os.path.join(outcsv, case_id + '-' + sheet + '.csv'), os.path.join(outcsv, case_id + '.csv')):
        if os.path.exists(c):
            rows = list(csv.reader(open(c, encoding='utf-8')))
            col, row = a1(ref)
            ci = 0
            for ch in col: ci = ci * 26 + (ord(ch) - 64)
            ci -= 1
            if row - 1 < len(rows) and ci < len(rows[row - 1]): return rows[row - 1][ci]
            return ''
    return ''

from openpyxl import load_workbook
_books = {}
def cell_value(case_id, sheet, ref):
    if case_id not in _books:
        _books[case_id] = load_workbook(os.path.join(out, case_id + '.xlsx'), data_only=True)
    c = _books[case_id][sheet][ref]
    return c.value, c.data_type

def norm(v, t):
    # types come from LibreOffice's own saved results (xlsx cached values), not from text
    if v is None or v == '': return None
    if t == 'e' or (isinstance(v, str) and (v.startswith('Err:') or v in ('#DIV/0!','#REF!','#NAME?','#VALUE!','#N/A','#NUM!'))):
        s = str(v)
        if s.startswith('Err:522') or s.startswith('Err:523'): return {'error': 'CIRCULAR'}
        return {'error': s}
    if isinstance(v, bool): return v
    if isinstance(v, (int, float)): return float(v)
    return v

expected = {}
for case in cases:
    multi = len(case['sheets']) > 1
    vals = []
    for sheet, ref in case['check']:
        v, t = cell_value(case['id'], sheet, ref)
        s = csv_text(case['id'], sheet, ref)
        if s.startswith('Err:522') or s.startswith('Err:523'): vals.append({'error': 'CIRCULAR'})
        elif s.startswith('Err:'): vals.append({'error': s})
        else: vals.append(norm(v, t))
    expected[case['id']] = vals
json.dump(expected, open(os.path.join(HERE, 'expected.json'), 'w'), indent=1)
ver = subprocess.run(['soffice', '--version'], capture_output=True, text=True).stdout.strip()
json.dump({'oracle': ver, 'cases': len(cases)}, open(os.path.join(HERE, 'oracle-meta.json'), 'w'), indent=1)
shutil.rmtree(tmp)
print('ok', len(expected), ver)
