import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBrief, loadBriefs } from '../lib/brief.mjs';
import { runDir, OUT_ROOT } from '../lib/paths.mjs';
import { normalize } from '../lib/text.mjs';

test('세 브리프가 모두 유효하고 합성 표시가 있다', async () => {
  const briefs = await loadBriefs();
  assert.deepEqual(Object.keys(briefs).sort(), ['cafe', 'damum', 'math']);
  for (const b of Object.values(briefs)) {
    assert.deepEqual(validateBrief(b), [], b.id);
    assert.equal(b.synthetic, true);
    assert.match(b.note, /합성 자료/);
  }
});

test('고유 용어가 다른 브랜드 브리프의 사실·CTA 에 나오지 않는다', async () => {
  const briefs = Object.values(await loadBriefs());
  for (const b of briefs) for (const o of briefs) if (o !== b) {
    const text = normalize([o.brand, o.cta, ...o.facts.map(f => f.text)].join(' '));
    for (const term of [b.brand, ...b.uniqueTerms]) assert.ok(!text.includes(normalize(term)), `${b.id} 용어 ${term} 가 ${o.id} 에 있음`);
  }
});

test('잘못된 브리프는 오류를 낸다', () => {
  assert.ok(validateBrief({ synthetic: false, facts: [] }).length > 3);
});

test('결과 폴더는 저장소 밖이다', () => {
  assert.ok(!OUT_ROOT.includes('cora-independent'));
  assert.ok(runDir('math', 'card', 'claude', 2).endsWith('runs/math/card/claude/v2'));
});

test('브랜드 무늬(motif)는 grid·tiles·wood 중 하나이고 세 브랜드가 서로 다르다', async () => {
  const briefs = Object.values(await loadBriefs());
  for (const b of briefs) assert.ok(['grid', 'tiles', 'wood'].includes(b.visual.motif), b.id);
  assert.equal(new Set(briefs.map(b => b.visual.motif)).size, 3);
  assert.ok(validateBrief({ ...briefs[0], visual: { ...briefs[0].visual, motif: 'stars' } }).includes('visual'));
});
