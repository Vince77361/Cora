import { test } from 'node:test';
import assert from 'node:assert/strict';
import { experimentMaterial } from '../lib/cora/experiment';
import { analyzeCSV } from '../lib/cora/analytics';
test('Experiment keeps source limitations and human hypothesis without inventing growth predictions', () => {
  const a = analyzeCSV('date,title,reach,saves,likes,comments\n2026-09-01,a,,0,0,0');
  const r = experimentMaterial(a, '첫 장 제목을 구체화해서 저장 여부를 비교한다.');
  assert.ok(r.text.includes(a.summary));
  assert.ok(r.text.includes('비율 미계산'));
  assert.ok(r.text.includes('성장 보장이 아닙니다'));
  assert.equal(r.hypothesis, '첫 장 제목을 구체화해서 저장 여부를 비교한다.');
  assert.throws(() => experimentMaterial(a, '짧음'));
  assert.throws(() => experimentMaterial({ summary: 'forged' }, '충분히 긴 가설을 작성합니다'));
});
