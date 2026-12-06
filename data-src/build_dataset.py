"""Builds public/data/co2.json from Our World in Data's CO2 dataset (CC BY 4.0).
Source: https://github.com/owid/co2-data  (owid-co2-data.csv)
Usage: python3 data-src/build_dataset.py /path/to/owid-co2-data.csv"""
import csv, json, sys, datetime
src = sys.argv[1]
rows = []
with open(src, encoding='utf-8') as f:
    for r in csv.DictReader(f):
        iso = r['iso_code']
        if len(iso) != 3 or iso.startswith('OWID'):  # countries only, no regions/aggregates
            continue
        y = int(r['year'])
        if y < 2000: continue
        if not r['population'] or not r['co2']: continue
        rows.append([r['country'], iso, y, int(float(r['population'])), round(float(r['co2']), 3)])
rows.sort(key=lambda x: (x[0], x[2]))
years = sorted({r[2] for r in rows})
out = {
  'source': 'Our World in Data, CO2 and Greenhouse Gas Emissions dataset (owid-co2-data.csv), https://github.com/owid/co2-data, licence CC BY 4.0',
  'columns': ['Country', 'ISO code', 'Year', 'Population', 'CO2 (million t)'],
  'rows': rows,
  'years': [years[0], years[-1]],
  'built': datetime.date.today().isoformat(),
}
json.dump(out, open('public/data/co2.json', 'w'), separators=(',', ':'))
print(len(rows), 'rows', years[0], years[-1], len({r[0] for r in rows}), 'countries')
