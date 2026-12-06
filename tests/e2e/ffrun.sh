# Firefox run for a remote container: python3 tests/e2e/hostile.py, then the summary as one JSON line
python3 tests/e2e/hostile.py webout firefox ffout.json > ffrun.log 2>&1
echo FFJSON
python3 -c "import json; print(json.dumps(json.load(open('ffout.json'))))" || tail -30 ffrun.log
