// D78 점검표 여섯 줄, D64 2,300자 캡션 미통과, D119 한도 초과 미통과(저장은 막지 않음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { validateDraft } from '@/features/card-editor/utils/model';
import { checklist, unmatchedNumbers } from '@/features/card-editor/utils/checklist';
import { ChecklistView } from '@/features/card-editor/components/checklist-view';

const d = (o: { headline?: string; caption?: string; body?: string } = {}) =>
  validateDraft({
    brief: {
      brand: '합성',
      audience: '',
      goal: '',
      material: '모임은 매주 목요일 저녁 7시에 열립니다. 정원 12명.',
      sourceUrl: '',
      accent: '#205b4a',
    },
    idea: '',
    caption: o.caption ?? '목요일 7시에 만나요.',
    slides: [
      {
        id: 'a',
        headline: o.headline ?? '목요일 저녁 모임',
        body: o.body ?? '저녁 7시, 정원 12명',
      },
      { id: 'b', headline: '신청', body: '예약 페이지에서' },
    ],
  });

test('점검표는 여섯 줄이고 정상 초안은 모두 통과', () => {
  const rows = checklist(d());
  assert.equal(rows.length, 6);
  assert.ok(
    rows.every(r => r.pass),
    JSON.stringify(rows.filter(r => !r.pass))
  );
});
test('2,300자 캡션과 30자 넘는 제목은 저장되지만 미통과 줄로 남는다', () => {
  const x = d({ caption: '가'.repeat(2300), headline: '가'.repeat(34) });
  const rows = checklist(x);
  assert.equal(rows.find(r => r.id === 'caption')!.pass, false);
  assert.equal(rows.find(r => r.id === 'caption')!.detail, '2,300 / 2,200자');
  assert.match(rows.find(r => r.id === 'text-limit')!.detail, /1번 제목 34\/30자/);
  const html = renderToStaticMarkup(React.createElement(ChecklistView, { draft: x, version: 3 }));
  assert.match(html, /미통과 2줄/);
  assert.match(html, /저장본 v3/);
});
test('자료에 없는 숫자를 찾는다', () => {
  assert.deepEqual(unmatchedNumbers(d({ body: '저녁 8시, 정원 12명' })), ['8']);
});
