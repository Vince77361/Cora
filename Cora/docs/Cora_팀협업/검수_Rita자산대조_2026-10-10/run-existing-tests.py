import json
import os
import runpy
import sys
from pathlib import Path

root = Path(__file__).parent
os.environ['CARDNEWS_DATA'] = str(root / 'test-data')
os.environ['CARDNEWS_RECIPES'] = str(root / 'test-recipes')
results = []
for filename in ['test_통자수.py', 'test_프롬프트.py']:
    path = root / 'source/cardnews/cardnews/dify/tests' / filename
    try:
        namespace = runpy.run_path(str(path))
    except Exception as error:
        results.append({'file': filename, 'collection': 'failed', 'error': type(error).__name__ + ': ' + str(error)})
        continue
    for name, function in namespace.items():
        if name.startswith('test_') and callable(function):
            try:
                function()
                results.append({'file': filename, 'test': name, 'status': 'passed'})
            except Exception as error:
                results.append({'file': filename, 'test': name, 'status': 'failed', 'error': type(error).__name__ + ': ' + str(error)})
report = {'runner': 'existing zero-argument test functions, Python ' + sys.version.split()[0], 'results': results}
(root / 'offline-python-results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps({'passed': sum(r.get('status') == 'passed' for r in results), 'failed': sum(r.get('status') == 'failed' for r in results), 'collection_errors': sum(r.get('collection') == 'failed' for r in results), 'errors': [r for r in results if r.get('status') == 'failed' or r.get('collection') == 'failed']}, ensure_ascii=False, indent=2))
