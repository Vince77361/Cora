// D45 한 줄 요청 + 펼치는 세부 설정: 펼치지 않아도 생성되고, 펼친 값은 저장본 design에 남는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDraft, brandDesign, seedInstructions } from '@/features/card-editor/utils/model';
import { generateCards } from '@/features/card-editor/services/content-generation';

const seed = (design: object) =>
  validateDraft({
    design,
    brief: {
      brand: '합성',
      audience: '',
      goal: '모임 안내',
      material: '모임은 목요일 저녁 7시에 열립니다.',
      sourceUrl: '',
      accent: '#205b4a',
    },
    idea: '',
    caption: '',
    slides: [
      { id: 'a', headline: '', body: '' },
      { id: 'b', headline: '', body: '' },
    ],
  });
const fake = async (prompt: string) => {
  assert.ok(prompt.length > 0);
  return JSON.stringify({
    slides: [
      { headline: '목요일 모임', body: '저녁 7시' },
      { headline: '신청', body: '예약 페이지' },
    ],
    caption: '오세요',
  });
};

test('세부 설정을 펼치지 않으면 브랜드 기본 디자인으로 생성된다', async () => {
  const d = await generateCards(
    seed(brandDesign({ font: 'pretendard' })),
    seedInstructions('', '', ''),
    undefined,
    '',
    fake
  );
  assert.equal(d.design?.font, 'pretendard');
  assert.equal(d.design?.ratio, '4:5');
});
test('펼쳐 고른 비율·글꼴은 생성 결과 design에 그대로 남는다', async () => {
  const d = await generateCards(
    seed({ ...brandDesign(null), ratio: '9:16', font: 'noto-sans-kr' }),
    seedInstructions('브랜드 말투', '짧게', '예약하기'),
    undefined,
    '',
    fake
  );
  assert.equal(d.design?.ratio, '9:16');
  assert.equal(d.design?.font, 'noto-sans-kr');
});
test('한 줄 요청과 CTA는 브랜드 지시 뒤에 붙는다', () => {
  assert.equal(
    seedInstructions('브랜드 말투', '짧게', '예약하기'),
    "브랜드 말투\n이번 요청: 짧게\n마지막 카드의 행동 안내는 '예약하기'로 끝낸다."
  );
  assert.equal(seedInstructions('브랜드 말투', '', ''), '브랜드 말투');
});
