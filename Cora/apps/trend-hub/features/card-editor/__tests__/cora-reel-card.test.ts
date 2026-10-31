// 사진 표지형(reel) 카드뉴스(유비 10/30, 레퍼런스 fashion_platform·ekke·the_edit): 사진 꽉 채움 + 아래 그라데이션 + 말머리·짧은 제목.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDraft,
  defaultDesign,
  CARD_TEMPLATES,
  type Draft,
} from '@/features/card-editor/utils/model';
import { artwork } from '@/features/card-editor/services/artwork';
import { generateCards } from '@/features/card-editor/services/content-generation';
import { BUILTIN_TEMPLATES } from '@/features/card-editor/services/library';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const draft = (slides: Draft['slides'], template: 'reel' | 'magazine' = 'reel'): Draft =>
  validateDraft({
    brief: {
      brand: '무드웨어',
      audience: '',
      goal: '',
      sourceUrl: '',
      accent: '#205b4a',
      material: '자료',
    },
    idea: '롱슬리브',
    origin: 'llmgw',
    postedUrl: '',
    caption: '',
    design: { ...defaultDesign, template },
    slides,
  });

test('reel이 새 기본 템플릿이고 고를 수 있는 목록 맨 앞이다', () => {
  assert.equal(defaultDesign.template, 'reel');
  assert.equal(CARD_TEMPLATES[0].id, 'reel');
  assert.equal(BUILTIN_TEMPLATES[0].id, 'reel');
  assert.ok(
    CARD_TEMPLATES.some(t => t.id === 'magazine'),
    '예전 템플릿도 그대로 고른다'
  );
});

test('말머리(kicker)는 30자까지 저장하고 없어도 된다', () => {
  const d = draft([
    { id: 'a', headline: '제목', body: '', kicker: '저장하고 봐야 하는 롱슬리브' },
    { id: 'b', headline: '둘', body: '' },
    { id: 'c', headline: '셋', body: '' },
  ]);
  assert.equal(d.slides[0].kicker, '저장하고 봐야 하는 롱슬리브');
  assert.equal(d.slides[1].kicker, undefined);
  assert.throws(
    () =>
      draft([
        { id: 'a', headline: '제목', body: '', kicker: '가'.repeat(31) },
        { id: 'b', headline: '둘', body: '' },
        { id: 'c', headline: '셋', body: '' },
      ]),
    /말머리/
  );
});

test('표지: 사진이 화면 전체, 아래 그라데이션, 말머리와 줄바꿈한 제목이 아래쪽, 장 번호 없음', () => {
  const d = draft([
    {
      id: 'a',
      headline: '흔하지 않은\n롱슬리브 11개',
      body: '',
      kicker: '저장하고 봐야 하는',
      image: PNG,
    },
    { id: 'b', headline: '둘', body: '본문' },
    { id: 'c', headline: '셋', body: '' },
  ]);
  const a = artwork(d.slides[0], d, 0);
  assert.match(
    a.svg,
    /<image href="data:image\/png[^"]*" x="0" y="0" width="1080" height="1350" preserveAspectRatio="xMidYMid slice"/
  );
  assert.match(a.svg, /id="reelShade"/);
  assert.match(a.svg, />저장하고 봐야 하는</);
  assert.match(a.svg, />흔하지 않은</);
  assert.match(a.svg, />롱슬리브 11개</);
  assert.doesNotMatch(a.svg, /01 \/ 03/);
  // 제목은 화면 아래쪽 절반에 있다.
  const ys = [...a.svg.matchAll(/<text x="72" y="(\d+)"[^>]*font-weight="800"/g)].map(m =>
    Number(m[1])
  );
  assert.ok(ys.length === 2 && ys.every(y => y > 1350 * 0.6), String(ys));
  assert.equal(a.overflow, false);
});

test('사진이 없으면 짙은 바탕에 같은 그라데이션을 깔고 글자는 흰색', () => {
  const d = draft([
    { id: 'a', headline: '표지', body: '' },
    { id: 'b', headline: '헨리넥 롱슬리브', body: '깔끔하고 단정해서 출근룩으로 딱' },
    { id: 'c', headline: '셋', body: '' },
  ]);
  const a = artwork(d.slides[1], d, 1);
  assert.match(a.svg, /<rect width="1080" height="1350" fill="#1c1c1f"\/>/);
  assert.match(a.svg, /id="reelShade"/);
  assert.match(a.svg, /fill="#ffffff"[^>]*>헨리넥 롱슬리브</);
  assert.match(a.svg, />깔끔하고 단정해서 출근룩으로 딱</);
});

test('강조 단어는 노랑, 아주 긴 제목은 글자를 줄여 넘치지 않는다', () => {
  const d = draft([
    {
      id: 'a',
      headline: '시계 12개 중 하나는 맘에 들걸? 이번 가을 꼭 사야 할 시계 모음 총정리',
      body: '',
      style: { emphasis: '12개' },
    },
    { id: 'b', headline: '둘', body: '' },
    { id: 'c', headline: '셋', body: '' },
  ]);
  const a = artwork(d.slides[0], d, 0);
  assert.match(a.svg, /<tspan fill="#FFE14D">12개<\/tspan>/);
  assert.equal(a.overflow, false);
});

test('reel 카드 AI: 프롬프트에 말머리·말투 규칙, 답의 kicker를 저장', async () => {
  const d = draft([
    { id: 'a', headline: '', body: '' },
    { id: 'b', headline: '', body: '' },
    { id: 'c', headline: '', body: '' },
  ]);
  let prompt = '';
  const out = await generateCards(d, '', undefined, '', async p => {
    prompt = p;
    return JSON.stringify({
      slides: [
        { kicker: '저장 필수', headline: '흔하지 않은\n롱슬리브 3개', body: '' },
        { headline: '페이크 레이어드', body: '한 장으로 겹쳐 입은 느낌' },
        { headline: '저장해 둬', body: '가을에 꺼내 보기' },
      ],
      caption: 'c',
    });
  });
  assert.match(prompt, /kicker/);
  assert.match(prompt, /하나는 맘에 들걸\?/);
  assert.match(prompt, /줄마다 12자/);
  assert.equal(out.slides[0].kicker, '저장 필수');
  assert.equal(out.slides[0].headline, '흔하지 않은\n롱슬리브 3개');
  assert.equal(out.slides[1].kicker, undefined);
});

test('reel이 아닌 템플릿 프롬프트는 예전 그대로(말머리 규칙 없음)', async () => {
  const d = draft(
    [
      { id: 'a', headline: '', body: '' },
      { id: 'b', headline: '', body: '' },
      { id: 'c', headline: '', body: '' },
    ],
    'magazine'
  );
  let prompt = '';
  await generateCards(d, '', undefined, '', async p => {
    prompt = p;
    return JSON.stringify({
      slides: [
        { headline: 'a', body: '' },
        { headline: 'b', body: '' },
        { headline: 'c', body: '' },
      ],
      caption: '',
    });
  });
  assert.doesNotMatch(prompt, /kicker/);
});
