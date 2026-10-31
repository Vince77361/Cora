// 정보 전달 영상 AI 대본: 영상 유형(정보 전달만, 나머지 준비 중)·세부 모양·장면 요소, 맞지 않는 요소는 핵심어 카드로, 예시 대본, 판 문서 만들기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateShortsRequest,
  validateShortsScript,
  shortsPrompt,
  sampleShortsScript,
  INFO_SHAPES,
  VIDEO_TYPES,
} from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';
import { validateVideoDoc } from '../utils/scene-doc';

test('영상 유형: 사진 릴스·정보 전달만 만들고 나머지는 준비 중, 유형이 없으면 예전 사진 영상', () => {
  assert.throws(() => validateShortsRequest({ type: 'ad', topic: '가을 신메뉴 라떼' }), /준비 중/);
  assert.equal(validateShortsRequest({ type: 'info', topic: '가을 신메뉴 라떼' }).type, 'info');
  assert.equal(validateShortsRequest({ topic: '가을 신메뉴 라떼' }).type, undefined);
  assert.throws(
    () => validateShortsRequest({ type: 'info', shape: 'dance', topic: '가을 신메뉴 라떼' }),
    /세부 모양/
  );
  assert.deepEqual(
    VIDEO_TYPES.map(t => [t.id, t.ready]),
    [
      ['reel', true],
      ['info', true],
      ['ad', false],
      ['review', false],
      ['daily', false],
    ]
  );
  assert.deepEqual(Object.keys(INFO_SHAPES), [
    'why',
    'compare',
    'numbers',
    'howto',
    'list',
    'news',
  ]);
});

test('지시문: 세부 모양 대본 구성, 요소 고르기 규칙, JSON에 visual, 사진 30% 이하', () => {
  const p = shortsPrompt(
    validateShortsRequest({ type: 'info', shape: 'compare', topic: '원두 고르는 법', count: 5 })
  );
  assert.match(p, new RegExp(INFO_SHAPES.compare.flow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(p, /숫자가 핵심인 문장 → number/);
  assert.match(p, /"visual"/);
  assert.match(p, /30%/);
  const auto = shortsPrompt(
    validateShortsRequest({ type: 'info', topic: '원두 고르는 법', count: 5 })
  );
  assert.match(auto, /shape에 적는다/, '세부 모양을 비우면 AI가 고른다');
  assert.doesNotMatch(
    shortsPrompt(validateShortsRequest({ topic: '원두 고르는 법', count: 5 })),
    /"visual"/,
    '유형이 없으면 예전 지시문'
  );
});

test('AI 답 검사: 맞지 않는 요소는 그 장면 핵심어 카드로 바꾸고 몇 장인지 센다', () => {
  const s = validateShortsScript(
    {
      type: 'info',
      shape: 'why',
      title: '왜 다들 / 버리나',
      scenes: [
        {
          narration: '*평가*를 2월에 멈췄습니다.',
          visual: { kind: 'flow', steps: [{ title: '중단' }, { title: '권고' }] },
        },
        { narration: '틀린 문제가 *27.6%*였습니다.', visual: { kind: 'x' } },
        {
          narration: '*순위*가 크게 달랐습니다.',
          visual: {
            kind: 'flow',
            steps: Array.from({ length: 7 }, (_, k) => ({ title: `단계${k}` })),
          },
        },
        {
          narration: '사진으로 보면 이렇습니다.',
          visual: { kind: 'photo' },
          image_prompt: 'a cafe counter',
        },
      ],
      facts: [],
    },
    { type: 'info' }
  );
  assert.equal(s.type, 'info');
  assert.equal(s.shape, 'why');
  assert.equal(s.replaced, 2);
  assert.equal(s.scenes[0].visual!.kind, 'flow');
  assert.deepEqual(s.scenes[1].visual, { kind: 'card', title: '27.6%' });
  assert.deepEqual(s.scenes[2].visual, { kind: 'card', title: '순위' });
  assert.equal(s.scenes[3].visual!.kind, 'photo');
  assert.equal(s.scenes[3].imagePrompt, 'a cafe counter');
});

test('예시 대본(AI 없음): 숫자가 있는 문장은 숫자 게이지, 없으면 핵심어 카드', () => {
  const s = sampleShortsScript(
    validateShortsRequest({
      type: 'info',
      topic: '벤치마크를 버린 이유',
      count: 4,
      material:
        'OpenAI는 2월에 평가를 멈췄습니다. 그중 27.6%가 다시 검토됐습니다. 순위가 크게 달라졌습니다.',
    })
  );
  assert.equal(s.type, 'info');
  const kinds = s.scenes.map(x => x.visual!.kind);
  assert.ok(kinds.includes('number'));
  assert.ok(kinds.includes('card'));
  const n = s.scenes.find(x => x.visual!.kind === 'number')!.visual as {
    value: string;
    label: string;
  };
  assert.equal(n.value, '27.6%');
  assert.equal(n.label, '그중 다시 검토됐습니다', '숫자 뒤 조사(가)는 이름표에 남기지 않는다');
});

test('판 문서 만들기: 숏폼은 9:16 판에 위 고정 제목, 롱폼은 16:9 판', () => {
  const sh = sampleShortsScript(
    validateShortsRequest({
      type: 'info',
      topic: '벤치마크를 버린 이유',
      count: 4,
      material: '그중 27.6%가 다시 검토됐습니다.',
    })
  );
  const d = shortsDoc(sh, { brand: 'b', accent: '#205b4a' });
  assert.equal(d.look, 'board');
  assert.equal(d.ratio, '9:16');
  assert.ok(d.scenes.every(x => x.visual));
  assert.ok(
    d.scenes[0].layers?.some(l => l.kind === 'text'),
    '위 고정 제목'
  );
  validateVideoDoc(d);
  const lg = sampleShortsScript(
    validateShortsRequest({ type: 'info', kind: 'long', topic: '벤치마크를 버린 이유', count: 5 })
  );
  const ld = shortsDoc(lg, { brand: 'b', accent: '#205b4a' });
  assert.equal(ld.look, 'board');
  assert.equal(ld.ratio, '16:9');
  // 예전 사진 대본은 그대로
  assert.notEqual(
    shortsDoc(sampleShortsScript(validateShortsRequest({ topic: '가을 신메뉴 라떼', count: 4 })), {
      brand: 'b',
      accent: '#205b4a',
    }).look,
    'board'
  );
});

test('검수: 정보 전달 영상에서 사진 장면이 30%를 넘으면 요소로 바꿔 보라고, AI 검수 자료에 화면 요소', async () => {
  const { reviewVideo } = await import('../utils/review');
  const { aiReviewPrompt } = await import('../services/ai-review');
  const sh = sampleShortsScript(
    validateShortsRequest({
      type: 'info',
      topic: '벤치마크를 버린 이유',
      count: 8,
      material: '그중 27.6%가 다시 검토됐습니다.',
    })
  );
  const d = shortsDoc(sh, { brand: 'b', accent: '#205b4a' });
  assert.ok(!reviewVideo(d).some(f => f.id === 'info-photos'));
  const many = {
    ...d,
    scenes: d.scenes.map((s, i) => (i < 3 ? { ...s, visual: { kind: 'photo' as const } } : s)),
  };
  const f = reviewVideo(many).find(x => x.id === 'info-photos')!;
  assert.equal(f.level, 'should');
  assert.equal(f.rule, 'S15');
  assert.match(f.message, /3장/);
  const p = aiReviewPrompt(d);
  assert.match(p, /"visual":\{"kind":"number","value":"27.6%"/);
  // 롱폼 요소 장면도 1분 넘게 그대로면 알린다(L4)
  const lg = shortsDoc(
    sampleShortsScript(
      validateShortsRequest({
        type: 'info',
        kind: 'long',
        topic: '벤치마크를 버린 이유',
        count: 5,
      })
    ),
    { brand: 'b', accent: '#205b4a' }
  );
  lg.scenes[1] = { ...lg.scenes[1], seconds: 70 };
  assert.equal(reviewVideo(lg).find(x => x.id === 'still-long-1')?.rule, 'L4');
});
