import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSource } from '@/tests/support/source-text';
import { draftProhibitedExpressions } from '@/features/brands/services/draft-brand-review';
import { prohibitedExpressions, type BrandRules } from '@/lib/brand/brand-rules';
import type { Draft, Layer } from '@/features/card-editor/utils/model';
const rules = {
  clientId: 'client',
  version: 2,
  name: '합성',
  audience: '담당자',
  goal: '원문',
  voice: '간결',
  visualRules: '여백',
  pillars: '자료',
  avoid: '절대 보장\nPROMISE',
  accent: '#205b4a',
  evidence: '사람 지정',
  confirmedBy: 'actor',
  confirmedAt: '2026-10-13T00:00:00Z',
  changes: [],
} as BrandRules;
const layer = (id: string, text: string, extra = {}): Layer => ({
  id,
  type: 'text',
  x: 100,
  y: 100,
  w: 400,
  h: 100,
  z: 1,
  text,
  ...extra,
});
const draft = (): Pick<Draft, 'caption' | 'slides'> => ({
  caption: '확인 안내',
  slides: [
    {
      id: 'first',
      headline: '원문 확인',
      body: '자료를 확인해요.',
      layers: [layer('text', '절대 보장')],
    },
    {
      id: 'second',
      headline: '다음 단계',
      body: '담당자 질문',
      subtitle: 'PROMISE 내용은 다시 확인하세요.',
    },
  ],
});
test('custom text and subtitles are checked even if base headline/body/caption are clean; exact locations and input bytes retained', () => {
  const d = draft(),
    before = JSON.stringify(d);
  assert.deepEqual(draftProhibitedExpressions(rules, d), [
    { label: '1장 텍스트 요소 1', expressions: ['절대 보장'] },
    { label: '2장 자막', expressions: ['PROMISE'] },
  ]);
  assert.equal(JSON.stringify(d), before);
});
test('hidden, locked and fully transparent text remain stored-copy matches; images and other fields are not OCR evidence', () => {
  const d = draft();
  d.slides[0].layers = [
    layer('hidden', '절대 보장', { hidden: true, locked: true, opacity: 0 }),
    { id: 'shape', type: 'shape', x: 1, y: 1, w: 2, h: 2, z: 1, text: 'PROMISE', fill: '#fff' },
  ];
  d.slides[1].subtitle = undefined;
  assert.deepEqual(draftProhibitedExpressions(rules, d), [
    { label: '1장 텍스트 요소 1 (숨김)', expressions: ['절대 보장'] },
  ]);
});
test('editing a custom element removes its match without altering unrelated copy; old drafts still use the exact newline rule matcher', () => {
  const d = draft();
  d.slides[0].layers![0].text = '가능성을 직접 확인하세요.';
  assert.deepEqual(draftProhibitedExpressions(rules, d), [
    { label: '2장 자막', expressions: ['PROMISE'] },
  ]);
  const old = {
    caption: 'promise',
    slides: [{ id: 'legacy', headline: '절대 보장', body: '본문' }],
  };
  assert.deepEqual(draftProhibitedExpressions(rules, old), [
    { label: '캡션', expressions: prohibitedExpressions(rules, 'promise') },
    { label: '1장 제목', expressions: prohibitedExpressions(rules, '절대 보장') },
  ]);
});
test('rules are the captured version; matching does not normalize spaces, translate, infer semantically or combine fields', () => {
  const d = {
    caption: '절대',
    slides: [
      { id: 'one', headline: '보장', body: '절대  보장', layers: [layer('one', 'guaranteed')] },
    ],
  };
  assert.deepEqual(draftProhibitedExpressions(rules, d), []);
  assert.deepEqual(
    draftProhibitedExpressions({ ...rules, version: 3, avoid: '직접 확인' }, draft()),
    []
  );
});
test('studio supplies full draft and warning is outside the collapsed brand reference; old text-only callers remain supported', () => {
  const ui = readSource('features/brands/components/brand-reference.tsx'),
    studio = readSource('features/card-editor/components/studio.tsx');
  assert.match(ui, /draftProhibitedExpressions\(rules,draft\)/);
  assert.match(ui, /return <div>\{matches.length>0/);
  assert.match(
    studio,
    /<BrandReference rules=\{draft.brandRules\} currentVersion=\{currentClient\?\.version\} draft=\{draft\}/
  );
  assert.match(ui, /prohibitedExpressions\(rules,text\)/);
});
