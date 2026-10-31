import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparationReadiness, type ReadinessInput } from '../lib/cora/preparation-readiness';
import { defaults } from '../lib/cora/preparation-model';
const ready = (): ReadinessInput => ({
  settings: { ...defaults, material: '확인 가능한 제품 설명의 실제 자료입니다.' },
  sources: [],
  backlog: 0,
  calls: 0,
  globalCalls: 0,
  running: false,
  unsaved: { brand: false, settings: false, content: false },
});
test('saved facts allow manual preparation even when recurring generation is disabled', () =>
  assert.deepEqual(preparationReadiness(ready()), []));
test('unsaved sections explain the individual save actions', () => {
  const v = ready();
  v.unsaved = { brand: true, settings: true, content: true };
  assert.equal(preparationReadiness(v).length, 3);
  assert.match(preparationReadiness(v).join(' '), /브랜드.*제작.*콘텐츠/);
});
test('selected deleted sources and insufficient facts cannot misleadingly appear ready', () => {
  const v = ready();
  v.settings = { ...defaults, sourceIds: ['gone'] };
  assert.match(preparationReadiness(v).join(' '), /없어진 자료.*10자/);
});
test('inventory checks the whole incoming batch and includes selected/held backlog', () => {
  const v = ready();
  v.backlog = 11;
  assert.match(preparationReadiness(v).join(' '), /새 묶음 2개/);
  v.backlog = 10;
  assert.deepEqual(preparationReadiness(v), []);
});
test('reservation limits, account ceiling and in-flight request stay separately visible', () => {
  const v = ready();
  v.calls = 3;
  v.globalCalls = 10;
  v.running = true;
  assert.equal(preparationReadiness(v).length, 3);
});
test('combined source length matches the server budget calculation', () => {
  const v = ready();
  v.settings.material = 'x'.repeat(12000);
  v.settings.sourceIds = ['long'];
  v.sources = [{ id: 'long', title: '보관 원문', text: 'x'.repeat(10000) }];
  assert.match(preparationReadiness(v).join(' '), /20,000/);
});
