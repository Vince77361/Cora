// 정보 전달 영상이 단조롭다(유비 10/29, Opus 5.5 소개 영상): 숫자 둘 이상은 막대로, '미확인' 같은 말은 화면에 안 쓰고,
// 레퍼런스가 없어도 장면 바탕색이 돌아가며 바뀐다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  improveVisual,
  validateShortsScript,
  validateShortsRequest,
  sampleShortsScript,
  shortsPrompt,
  DEFAULT_BOARD_BGS,
} from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';

test('한 문장에 같은 단위 숫자가 둘 이상이면 핵심어 카드 대신 막대', () => {
  const v = improveVisual('*GPT 6 Astra*는 86.08점, GPT 6.1 Sol은 85.9점입니다.', {
    kind: 'card',
    title: '충분한 대체제',
  });
  assert.equal(v.kind, 'bars');
  if (v.kind !== 'bars') return;
  assert.equal(v.unit, '점');
  assert.deepEqual(
    v.items.map(x => x.value),
    [86.08, 85.9]
  );
  assert.ok(
    v.items.every(x => Array.from(x.label).length <= 8),
    JSON.stringify(v.items)
  );
  assert.match(v.items[0].label, /Astra/);
  assert.match(v.items[1].label, /Sol/);
});

test('AI가 고른 막대·비교표는 그대로 둔다', () => {
  const bars = {
    kind: 'bars' as const,
    unit: '점',
    items: [
      { label: 'Opus', value: 86.29 },
      { label: 'Astra', value: 86.08 },
    ],
  };
  assert.deepEqual(improveVisual('Opus는 86.29점, Astra는 86.08점.', bars), bars);
});

test('화면 요소 글에 미확인·확인 중이 있으면 핵심어 카드로 바꾼다', () => {
  const v = improveVisual('상위 모델인 *Fable 5.1*보다도 앞섭니다.', {
    kind: 'card',
    title: '벤치마크 확인 중',
    note: '항목명·Fable 5.1 점수 미확인',
  });
  assert.equal(v.kind, 'card');
  assert.doesNotMatch(JSON.stringify(v), /확인/);
  assert.match(JSON.stringify(v), /Fable 5\.1/);
});

test('검사에서 고친 장면 수를 알려 준다', () => {
  const s = validateShortsScript(
    {
      type: 'info',
      title: 'a / b',
      scenes: [
        {
          narration: 'GPT 6 Astra는 86.08점, GPT 6.1 Sol은 85.9점입니다.',
          visual: { kind: 'card', title: '대체제' },
        },
        {
          narration: '*Opus 5.5*가 1위입니다.',
          visual: { kind: 'headline', lines: [{ text: '1위', tone: 'yellow' }] },
        },
        {
          narration: '정리하면 *Opus 5.5*입니다.',
          visual: { kind: 'card', title: '점수 확인 필요' },
        },
      ],
      facts: [],
    },
    { type: 'info' }
  );
  assert.equal(s.scenes[0].visual?.kind, 'bars');
  assert.equal(s.scenes[1].visual?.kind, 'headline');
  assert.doesNotMatch(JSON.stringify(s.scenes[2].visual), /확인/);
  assert.equal(s.improved, 2);
});

test('예시 대본도 점수를 숫자로 읽는다', () => {
  const r = validateShortsRequest({
    type: 'info',
    topic: 'Claude Opus 5.5 벤치마크 1위',
    count: 3,
    material: 'Claude Opus 5.5가 86.29점으로 1위. GPT 6 Astra는 86.08점, GPT 6.1 Sol은 85.9점.',
  });
  const kinds = sampleShortsScript(r).scenes.map(x => x.visual?.kind);
  assert.ok(kinds.includes('bars'), kinds.join(','));
});

test('지시문: 카드는 한 번까지, 같은 종류 연달아 금지, 첫 장은 큰 글자, 미확인은 facts에만', () => {
  const p = shortsPrompt(
    validateShortsRequest({ type: 'info', topic: 'Claude Opus 5.5 벤치마크 1위', count: 5 })
  );
  assert.match(p, /card는 영상 전체에서 1번까지/);
  assert.match(p, /연달아/);
  assert.match(p, /첫 장면은 headline/);
  assert.match(p, /미확인/);
});

test('레퍼런스 색이 없어도 장면 바탕색이 돌아가며 바뀐다', () => {
  const r = validateShortsRequest({
    type: 'info',
    topic: 'Claude Opus 5.5 벤치마크 1위',
    count: 4,
  });
  const d = shortsDoc(sampleShortsScript(r), { brand: 'b', accent: '#205b4a' });
  assert.deepEqual(
    d.scenes.map(s => s.boardBg),
    [0, 1, 2, 3].map(i => DEFAULT_BOARD_BGS[i % DEFAULT_BOARD_BGS.length])
  );
  assert.ok(new Set(DEFAULT_BOARD_BGS).size >= 3);
});

test('순위(1위)는 막대로 만들지 않는다', () => {
  const card = { kind: 'card' as const, title: '1위' };
  assert.deepEqual(
    improveVisual(
      'Opus 5.5 벤치마크 1위, 알고 계셨나요? Opus 5.5가 86.29점으로 벤치마크 1위.',
      card
    ),
    card
  );
});

test('세로(9:16) 막대: 막대와 이름표가 요소 칸 안에 들어간다(판 위 여백을 두 번 더하지 않는다)', async () => {
  const { visualParts } = await import('../render/visual');
  for (const ratio of ['9:16', '16:9'] as const) {
    const sc = {
      id: 'a',
      headline: '',
      body: '',
      captions: [],
      narration: '',
      motion: 'none' as const,
      seconds: 3,
      visual: {
        kind: 'bars' as const,
        unit: '점',
        items: [
          { label: '6 Astra', value: 86.08 },
          { label: '6.1 Sol', value: 85.9 },
        ],
      },
    };
    const d = {
      ratio,
      format: 'short' as const,
      font: 'pretendard' as const,
      brand: 'b',
      accent: '#205b4a',
      captionStyle: 'basic' as const,
      transition: 'cut' as const,
      look: 'board' as const,
      scenes: [sc],
    };
    for (const p of visualParts(sc, d)) {
      const m = p.svg.match(/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/);
      assert.ok(m, '막대');
      const bottom = Number(m![1]) + Number(m![2]);
      assert.ok(
        bottom < p.h * 0.9,
        `${ratio} 막대 아래 ${bottom} / 칸 ${p.h} — 이름표 자리가 남아야 한다`
      );
    }
  }
});

test('밝은 바탕색 장면은 위 고정 제목을 어두운 글자로(노랑 위 노랑 금지)', () => {
  const r = validateShortsRequest({
    type: 'info',
    topic: 'Claude Opus 5.5 벤치마크 1위',
    count: 3,
  });
  const d = shortsDoc(sampleShortsScript(r), { brand: 'b', accent: '#205b4a' });
  const colors = (i: number) =>
    (d.scenes[i].layers ?? [])
      .filter(l => l.kind === 'text')
      .map(l => (l as { color: string }).color.toLowerCase());
  assert.equal(d.scenes[0].boardBg, '#FFE14D');
  assert.ok(colors(0).length > 0 && colors(0).every(c => c === '#121228'), colors(0).join(','));
  assert.deepEqual(colors(1), ['#ffd84d', '#ffffff'], '어두운 바탕은 그대로');
});

test('예시 대본 숫자 게이지 이름표가 소수점(5.5)을 지우지 않는다', () => {
  const r = validateShortsRequest({
    type: 'info',
    topic: 'Claude Opus 5.5 벤치마크',
    count: 3,
    material: 'Claude Opus 5.5가 86.29점으로 벤치마크 1위입니다.',
  });
  const labels = sampleShortsScript(r)
    .scenes.map(x => x.visual)
    .filter(v => v?.kind === 'number')
    .map(v => (v as { label: string }).label);
  assert.ok(labels.length > 0);
  assert.ok(
    labels.every(l => !/Opus 55/.test(l)),
    labels.join(' / ')
  );
});
