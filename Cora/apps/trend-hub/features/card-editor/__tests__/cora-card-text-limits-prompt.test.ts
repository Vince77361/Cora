// 11/2: 카드 AI 지시문이 제목 80자·본문 300자를 허용해, 편집기 권장 한도(30·150자)를 넘는 초안이 나왔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCards } from '../services/content-generation';
import { CARD_TEXT_LIMITS, sampleBrief, type Draft } from '../utils/model';

const base = (): Draft => ({
  brief: { ...sampleBrief },
  idea: '책 모임 소개',
  slides: [0, 1, 2].map(i => ({ id: 's' + i, headline: '제목', body: '본문' })),
  caption: '',
  origin: 'source-outline',
  postedUrl: '',
  design: { ratio: '4:5', template: 'magazine', font: 'sans', textScale: 1 },
});

test('카드 AI 지시문은 편집기 권장 글자 한도(제목 30·본문 150자)를 쓴다', async () => {
  let prompt = '';
  await generateCards(base(), '', undefined, '', async p => {
    prompt = p;
    return JSON.stringify({
      slides: [0, 1, 2].map(() => ({ headline: '책 모임', body: '목요일 저녁 7시' })),
      caption: '캡션',
    });
  });
  assert.match(prompt, new RegExp(`${CARD_TEXT_LIMITS.headline}자 이내`));
  assert.match(prompt, new RegExp(`${CARD_TEXT_LIMITS.body}자 이내`));
  assert.doesNotMatch(prompt, /80자 이내|300자 이내/);
});
