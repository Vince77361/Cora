import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCSV } from '../lib/cora/analytics';
const header = 'date,title,reach,saves,likes,comments\n';
test('Exact repeated records do not inflate diagnosis sample or denominators', () => {
  const r = analyzeCSV(
    header + '2026-09-01,a,100,10,0,0\n2026-09-01,a,100,10,0,0\n2026-09-02,b,900,9,,0'
  );
  assert.equal(r.quality.duplicateRows, 1);
  assert.equal(r.quality.rateEligibleRows, 2);
  assert.equal(r.rows[1].saveRate, null);
  assert.equal(r.quality.missing.likes, 1);
  assert.match(r.summary, /1.90%/);
  assert.match(r.recommendations[0], /적습니다/);
});
test('Ambiguous columns and unsafe or nondecimal counts are rejected', () => {
  for (const csv of [
    'date,title,reach,saves,likes,comments,reach\n2026-09-01,a,1,1,1,1,1',
    header + '2026-09-01,a,1,1,1',
    header + '2026-09-01,a,1,1,1,1,extra',
    ...['1e3', '0x10', '9007199254740992', '1.5'].map(n => header + `2026-09-01,a,${n},1,1,1`),
  ])
    assert.throws(() => analyzeCSV(csv));
});
test('Inconsistent save/reach counts remain visible but are excluded; zero differs from missing', () => {
  const r = analyzeCSV(
    header + '2026-09-01,a,10,11,0,0\n2026-09-02,b,100,0,0,0\n2026-09-03,c,,0,,'
  );
  assert.equal(r.rows[0].saves, 11);
  assert.equal(r.rows[0].saveRate, null);
  assert.equal(r.rows[1].saveRate, 0);
  assert.equal(r.quality.rateEligibleRows, 1);
  assert.equal(r.quality.missing.reach, 1);
  assert.match(r.warnings.join(' '), /집계 기준/);
});
