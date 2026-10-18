import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../report/summary.mjs';
const row = (brand, route, o = {}) => ({ brand, format: 'card', route, version: 1, pass12: true, l3mean: 4.3, l3pass: true, uncertain: false, minutes: 5, humanInterventions: 0, costKRW: 0, repro: false, ...o });
const set = (route, o, reproOk = true) => ['math', 'damum', 'cafe'].flatMap(b => [row(b, route, o), row(b, route, { ...o, repro: true, l3pass: reproOk && (o.l3pass ?? true), pass12: reproOk && (o.pass12 ?? true) })]);

test('조건을 모두 만족하고 평균이 가장 높은 경로가 이긴다', () => {
  const r = decide([...set('claude', { l3mean: 4.5 }), ...set('cora', { l3mean: 4.1 })]);
  assert.equal(r.card.winner, 'claude');
});
test('한 브랜드라도 1·2층 불합격이면 제외', () => {
  const rows = set('claude', { l3mean: 4.8 }); rows[0].pass12 = false;
  const r = decide([...rows, ...set('cora', { l3mean: 4.1 })]);
  assert.equal(r.card.winner, 'cora');
});
test('불확실, 재현 실패, 시간 초과, 사람 개입은 제외', () => {
  assert.equal(decide(set('claude', { uncertain: true, l3pass: false })).card.winner, null);
  assert.equal(decide(set('claude', {}, false)).card.winner, null);
  assert.equal(decide(set('claude', { minutes: 11 })).card.winner, null);
  assert.equal(decide(set('rita', { humanInterventions: 1 })).card.winner, null);
});
