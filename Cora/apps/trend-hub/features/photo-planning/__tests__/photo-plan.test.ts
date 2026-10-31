// 사진 계획 규칙(화풍·장면 검사·지시문)과 그림 속 글자 검사를 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { BrandRules } from '@/lib/brand/brand-rules';
import {
  PHOTO_STYLES,
  planPrompt,
  sceneProblem,
  validatePlan,
  parsePlan,
  imagePrompt,
  cardImagePrompt,
  NO_TEXT_RULE,
  scenePrompt,
  parseScenes,
  imageSizeFor,
} from '../utils/photo-plan';
import sharp from 'sharp';
import { checkImageText, defaultOcrRunner } from '../services/image-text-check';

const rules = {
  clientId: 'c',
  version: 1,
  name: '합성 천문 교실',
  audience: '초등 학부모',
  goal: '관측 교실 소개',
  voice: '차분한 존댓말',
  visualRules: '밤하늘 남색과 따뜻한 노랑, 여백 많은 구성',
  pillars: '',
  avoid: '관측 보장\n최고',
  accent: '#1f4e79',
  evidence: '',
  confirmedBy: '',
  confirmedAt: '',
  changes: [],
} as BrandRules;
const slides = Array.from({ length: 7 }, (_, i) => ({
  headline: `제목 ${i + 1}`,
  body: `본문 ${i + 1}`,
}));
const style = PHOTO_STYLES[1].id;
const good = {
  style,
  characters: '초등 남자아이: 파란 패딩, 노란 목도리',
  slots: [
    { card: 1, scene: '눈 내리는 밤 창가에서 망원경을 보는 아이' },
    { card: 3, scene: '책상 위 별자리 지도와 손전등' },
    { card: 5, scene: '운동장에 모인 아이들이 하늘을 가리키는 모습' },
  ],
};

test('화풍 목록은 8개이고 id 가 겹치지 않는다', () => {
  assert.equal(PHOTO_STYLES.length, 8);
  assert.equal(new Set(PHOTO_STYLES.map(s => s.id)).size, 8);
});

test('계획 지시문에 카드·브랜드·화풍·출력 형식이 들어간다', () => {
  const p = planPrompt(slides, rules);
  for (const s of [
    '1. [표지] 제목 1',
    '7. [마무리] 제목 7',
    '밤하늘 남색',
    '관측 보장',
    PHOTO_STYLES[0].id,
    '"slots"',
    '3~4',
  ])
    assert.ok(p.includes(s), s);
});

test('정상 계획은 그대로 통과한다', () => {
  const r = validatePlan(good, 7, rules);
  assert.deepEqual(r.plan, good);
  assert.deepEqual(r.dropped, []);
});

test('형식이 틀리면 계획 전체를 버린다', () => {
  for (const [bad, why] of [
    [{ ...good, style: 'unknown' }, '화풍'],
    [{ ...good, slots: good.slots.slice(0, 2) }, '3~4'],
    [{ ...good, slots: [...good.slots, { card: 6, scene: 'a' }, { card: 7, scene: 'b' }] }, '3~4'],
    [{ ...good, slots: good.slots.map(s => (s.card === 1 ? { ...s, card: 2 } : s)) }, '표지'],
    [{ ...good, slots: [good.slots[0], good.slots[1], { card: 3, scene: 'x' }] }, '중복'],
    [{ ...good, slots: [good.slots[0], good.slots[1], { card: 9, scene: 'x' }] }, '범위'],
    [{ ...good, characters: 'x'.repeat(201) }, '인물'],
  ] as const) {
    const r = validatePlan(bad, 7, rules);
    assert.equal(r.plan, null, why);
    assert.match(r.reason, new RegExp(why));
  }
});

test('문제 장면은 빼고, 남은 장면이 부족하면 전체를 버린다', () => {
  assert.match(sceneProblem('달력에 25일 표시', rules)!, /숫자/);
  assert.match(sceneProblem('십이월 밤하늘', rules)!, /날짜|가격|시각/);
  assert.match(sceneProblem('간판에 "별 교실"이라고 쓴 건물', rules)!, /따옴표/);
  assert.match(sceneProblem('관측 보장 문구가 있는 포스터', rules)!, /피할/);
  assert.match(sceneProblem('가'.repeat(201), rules)!, /200/);
  assert.equal(sceneProblem('별을 보는 아이', rules), null);
  const one = validatePlan(
    { ...good, slots: [good.slots[0], { card: 3, scene: '시계가 9시' }, good.slots[2]] },
    7,
    rules
  );
  assert.deepEqual(
    one.plan?.slots.map(s => s.card),
    [1, 5]
  );
  assert.deepEqual(
    one.dropped.map(d => d.card),
    [3]
  );
  const cover = validatePlan(
    { ...good, slots: [{ card: 1, scene: '1등 학원' }, good.slots[1], good.slots[2]] },
    7,
    rules
  );
  assert.equal(cover.plan, null);
  assert.match(cover.reason, /표지/);
});

test('AI 답에서 JSON 을 꺼내고, 깨지면 이유를 돌려준다', () => {
  assert.deepEqual(
    parsePlan('설명\n```json\n' + JSON.stringify(good) + '\n```', 7, rules).plan,
    good
  );
  assert.match(parsePlan('계획을 못 짰습니다', 7, rules).reason, /JSON/);
});

test('그림 지시문은 영어: 영어 장면·화풍·인물·색·글자 금지 규칙이 들어간다', () => {
  const en = {
    ...good.slots[0],
    prompt: 'A child looking at falling snow through a window at night',
  };
  const p = imagePrompt(good, en, rules);
  for (const s of [en.prompt, PHOTO_STYLES[1].prompt, '파란 패딩', '#1f4e79', NO_TEXT_RULE])
    assert.ok(p.includes(s), s);
  assert.ok(!imagePrompt({ ...good, characters: '' }, en, rules).includes('Characters'));
  assert.ok(
    imagePrompt(good, good.slots[0], rules).includes(good.slots[0].scene),
    '영어 장면이 없으면 한국어 장면을 주제로 넘긴다'
  );
});

test('계획의 영어 장면은 글자·숫자·한글이 없을 때만 쓴다', () => {
  const plan = validatePlan(
    {
      ...good,
      slots: [
        { ...good.slots[0], prompt: 'A cozy window seat bathed in morning light' },
        { ...good.slots[1], prompt: 'A flashlight on a star map' },
        { ...good.slots[2], prompt: '창가 자리' },
      ],
    },
    7,
    rules
  ).plan!;
  assert.equal(plan.slots[0].prompt, 'A cozy window seat bathed in morning light');
  assert.equal(plan.slots[1].prompt, 'A flashlight on a star map', '숫자 없는 영어는 그대로');
  assert.equal(plan.slots[2].prompt, undefined, '한글이 섞이면 버리고 한국어 장면을 쓴다');
  assert.equal(
    validatePlan(
      {
        ...good,
        slots: [{ ...good.slots[0], prompt: 'Day 25 calendar' }, good.slots[1], good.slots[2]],
      },
      7,
      rules
    ).plan!.slots[0].prompt,
    undefined
  );
});

test('계획 없이 한 장 요청: 카드 문구는 주제로만 넘기고, 글자·도표를 그리지 말라고 한다', () => {
  const p = cardImagePrompt({ headline: '평일 점심 라떼', body: '고소한 원두' }, 1, 4, rules);
  assert.match(p, /cover image/);
  assert.match(p, /never write it/);
  assert.ok(p.includes(NO_TEXT_RULE));
  assert.ok(!p.includes('{"headline"'), '문구를 JSON 으로 넣지 않는다');
});

const png = async (svg: string) =>
  'data:image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
const plain = () =>
  png(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#7a3e1d"/><circle cx="200" cy="150" r="80" fill="#f3e3c3"/></svg>'
  );

test('글자 검사: 주입한 OCR 결과로 판정한다', async () => {
  const img = await plain();
  assert.deepEqual(await checkImageText(img, async () => ['SALE 50%']), {
    status: 'text',
    text: 'SALE 50%',
  });
  assert.deepEqual(await checkImageText(img, async () => []), { status: 'clean' });
  assert.deepEqual(await checkImageText(img, async () => ['•', 'A']), { status: 'clean' });
  assert.deepEqual(
    await checkImageText(img, async () => {
      throw new Error('ocr down');
    }),
    { status: 'unchecked' }
  );
  assert.deepEqual(await checkImageText(img, null), { status: 'unchecked' });
});

test(
  '글자 검사: 실제 OCR 실행 파일이 있으면 그림 속 글자를 찾는다',
  { skip: defaultOcrRunner() ? false : 'OCR 실행 파일 없음(리눅스 등)' },
  async () => {
    const withText = await png(
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#ffffff"/><text x="40" y="180" font-size="96" font-family="Helvetica" fill="#111">SALE 50%</text></svg>'
    );
    assert.equal((await checkImageText(withText)).status, 'text');
    assert.equal((await checkImageText(await plain())).status, 'clean');
  }
);

test('사진 장면 AI: 카드 내용을 영어 피사체로 받고, 규칙에 걸리거나 요청 밖 카드는 버린다', () => {
  const slides = [
    { headline: '표지', body: '' },
    { headline: '라떼 세트', body: '크루아상과 함께' },
    { headline: '원두', body: '예가체프' },
  ];
  const p = scenePrompt(slides, [2, 3], rules);
  assert.match(p, /사진이 필요한 카드: 2, 3/);
  assert.match(p, /사람보다/);
  assert.match(p, /라떼 세트/);
  const got = parseScenes(
    JSON.stringify({
      slots: [
        { card: 2, prompt: 'Overhead shot of a latte beside a flaky croissant' },
        { card: 3, prompt: 'Bag of 25 beans' },
        { card: 1, prompt: 'A cafe window' },
      ],
    }),
    [2, 3],
    rules
  );
  assert.deepEqual(got, { 2: 'Overhead shot of a latte beside a flaky croissant' });
  assert.deepEqual(parseScenes('장면을 못 정했습니다', [2], rules), {});
});

test('영어 장면이 있으면 카드 문구 대신 그것을 피사체로, 사람보다 사물을 주인공으로 지시한다', () => {
  const p = cardImagePrompt(
    { headline: '라떼 세트', body: '' },
    2,
    4,
    rules,
    'Overhead shot of a latte'
  );
  assert.match(p, /Subject: Overhead shot of a latte\./);
  assert.ok(!p.includes('라떼 세트'));
  assert.match(p, /never show a face/);
});

test('사진 비율: 표지는 세로, 본문 사진 칸은 가로', () => {
  assert.equal(imageSizeFor(1, '4:5'), 'portrait_4_3');
  assert.equal(imageSizeFor(1, '9:16'), 'portrait_16_9');
  assert.equal(imageSizeFor(2, '4:5'), 'landscape_16_9');
  assert.equal(imageSizeFor(3, '9:16'), 'landscape_4_3');
});
