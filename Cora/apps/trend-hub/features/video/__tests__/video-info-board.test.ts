// 정보 전달 영상 판(board): 요소를 부분 SVG로 나눠 그리기, 16:9·9:16 배치, 최소 글자 크기, 문서 검사.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVideoDoc, type VideoDoc, type VideoScene } from '../utils/scene-doc';
import {
  visualParts,
  boardRect,
  boardBackgroundSvg,
  boardCaptionSvg,
  countPartSvg,
  minFontPx,
} from '../render/visual';
import { frameSize } from '../render/scene-frame';
import type { SceneVisual } from '../utils/visual';

const scene = (visual: SceneVisual, i = 0): VideoScene => ({
  id: `s${i}`,
  headline: '',
  body: '',
  captions: [],
  narration: '',
  motion: 'none',
  seconds: 4,
  visual,
});
const doc = (ratio: VideoDoc['ratio'], visuals: SceneVisual[]): VideoDoc => ({
  ratio,
  font: 'pretendard',
  brand: 'b',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  look: 'board',
  ...(ratio === '9:16' ? { format: 'short' as const } : {}),
  scenes: visuals.map(scene),
});
const flow: SceneVisual = {
  kind: 'flow',
  steps: [
    { title: '평가 중단', note: '2월' },
    { title: 'Pro 권고', note: '2월' },
    { title: '권고 철회', note: '7월', pending: true },
  ],
};
const inside = (
  p: { x: number; y: number; w: number; h: number },
  r: { x: number; y: number; w: number; h: number }
) => p.x >= r.x - 1 && p.y >= r.y - 1 && p.x + p.w <= r.x + r.w + 1 && p.y + p.h <= r.y + r.h + 1;

test('흐름: 가로 화면은 왼쪽→오른쪽, 세로 화면은 위→아래, 모두 판 안', () => {
  const wide = doc('16:9', [flow]),
    parts = visualParts(wide.scenes[0], wide),
    r = boardRect(wide);
  assert.equal(parts.length, 3);
  assert.ok(parts[0].x < parts[1].x && parts[1].x < parts[2].x);
  assert.ok(parts.every(p => inside(p, r)));
  assert.deepEqual(
    parts.map(p => [p.index, p.count]),
    [
      [0, 3],
      [1, 3],
      [2, 3],
    ]
  );
  const tall = doc('9:16', [flow]),
    tp = visualParts(tall.scenes[0], tall),
    tr = boardRect(tall),
    { height: H } = frameSize('9:16');
  assert.ok(tp[0].y < tp[1].y && tp[1].y < tp[2].y);
  assert.ok(tp.every(p => inside(p, tr)));
  assert.ok(tr.y + tr.h <= (H * 2) / 3 + 1, '판은 위 3분의 2 안');
});

test('비교표는 머리+행, 숫자는 카운트업 부분, 키워드 띠는 화면보다 넓은 마키 부분', () => {
  const d = doc('16:9', [
    {
      kind: 'compare',
      columns: ['실험 버전', '공개 버전'],
      rows: [
        { label: '순위', left: '2위', right: '32위' },
        { label: '대상', left: '대화용', right: '실제 배포' },
        { label: '날짜', left: '3월', right: '4월' },
        { label: '점수', left: '1417', right: '1287' },
      ],
    },
    { kind: 'number', value: '27.6%', label: '다시 본 문제' },
    { kind: 'ticker', words: ['GPT', 'Claude', 'Gemini', 'Grok', 'Llama'] },
  ]);
  const c = visualParts(d.scenes[0], d);
  assert.equal(c.length, 5);
  assert.ok(c.every(p => p.count === 5));
  const n = visualParts(d.scenes[1], d);
  assert.equal(n.length, 1);
  assert.equal(n[0].role, 'count');
  assert.equal(n[0].countValue, '27.6%');
  assert.match(countPartSvg(n[0], d.scenes[1], d, '13.8%'), /<svg/);
  assert.notEqual(
    countPartSvg(n[0], d.scenes[1], d, '13.8%'),
    countPartSvg(n[0], d.scenes[1], d, '27.6%')
  );
  const t = visualParts(d.scenes[2], d);
  assert.equal(t[0].role, 'marquee');
  assert.ok(t[0].w > frameSize('16:9').width);
});

test('모든 요소의 글자는 최소 크기 이상(16:9 판 높이 4%, 9:16 폭 4.5%)', () => {
  const all: SceneVisual[] = [
    flow,
    { kind: 'number', value: '4,500원', label: '라떼 한 잔' },
    {
      kind: 'bars',
      unit: '%',
      items: [
        { label: '예측', value: 54 },
        { label: '실제', value: 60.8 },
      ],
    },
    { kind: 'list', items: ['메뉴 줄이기', '재고 버리는 돈', '손님 대기 시간'], numbered: true },
    { kind: 'card', title: '실험 버전', note: '03-26' },
    { kind: 'relation', left: '테스트 통과', right: '이슈 안 고쳐짐', dashed: true },
    {
      kind: 'compare',
      columns: ['A', 'B'],
      rows: [
        { label: '가', left: '1', right: '2' },
        { label: '나', left: '3', right: '4' },
      ],
    },
    { kind: 'ticker', words: ['하나', '둘', '셋', '넷'] },
  ];
  for (const ratio of ['16:9', '9:16', '4:5'] as const) {
    const d = doc(ratio, all),
      min = minFontPx(d);
    for (const s of d.scenes)
      for (const p of visualParts(s, d))
        assert.ok(p.fontPx >= min - 0.01, `${ratio} ${s.visual!.kind} ${p.fontPx}<${min}`);
  }
  assert.equal(Math.round(minFontPx(doc('9:16', [flow]))), Math.round(1080 * 0.045));
  assert.equal(
    Math.round(minFontPx(doc('16:9', [flow]))),
    Math.round(boardRect(doc('16:9', [flow])).h * 0.04)
  );
});

test('판 배경·자막: 어두운 바탕 위 흰 판, 검은 둥근 자막 상자가 세로 화면 아래 35% 밖', () => {
  const d = doc('9:16', [flow]),
    bg = boardBackgroundSvg(d);
  assert.match(bg, /#0b0b0d/i);
  assert.match(bg, /#ffffff/i);
  assert.match(bg, /<pattern/);
  const cap = boardCaptionSvg('그리고 7월에는 권고를 철회했습니다.', d, ['7월']);
  const m =
    /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"[^>]*fill="#111418"/.exec(
      cap
    )!;
  assert.ok(m, '검은 자막 상자');
  assert.ok(Number(m[2]) + Number(m[4]) <= 1920 * 0.65 + 1, '자막 상자가 위 65% 안');
});

test('문서 검사: board 모양과 장면 요소를 받고, 기존 문서는 그대로', () => {
  const d = validateVideoDoc(doc('16:9', [flow, { kind: 'card', title: '정리' }]));
  assert.equal(d.look, 'board');
  assert.deepEqual(d.scenes[0].visual, flow);
  assert.throws(
    () =>
      validateVideoDoc(doc('16:9', [{ kind: 'flow', steps: [] } as unknown as SceneVisual, flow])),
    /1번 장면 화면 요소: 흐름은 2~5개/
  );
  const old = {
    ratio: '9:16',
    font: 'pretendard',
    brand: 'b',
    accent: '#205b4a',
    captionStyle: 'basic',
    transition: 'cut',
    scenes: [scene(flow), scene(flow, 1)].map(({ visual: _v, ...s }) => s),
  };
  assert.deepEqual(validateVideoDoc(old), validateVideoDoc(JSON.parse(JSON.stringify(old))));
  assert.equal(validateVideoDoc(old).scenes[0].visual, undefined);
  // 글자 요소의 새 나타남: 밀려 들어오기와 이징
  const withLayer = {
    ...old,
    scenes: [
      {
        ...old.scenes[0],
        layers: [
          {
            id: 't',
            kind: 'text',
            text: '제목',
            start: 0,
            end: 2,
            x: 0.1,
            y: 0.1,
            w: 0.8,
            anim: 'slide',
            ease: 'in-out',
            size: 60,
            weight: 700,
            color: '#ffffff',
            align: 'center',
            lineHeight: 1.2,
            letterSpacing: 0,
          },
        ],
      },
      old.scenes[1],
    ],
  };
  const l = validateVideoDoc(withLayer).scenes[0].layers![0];
  assert.equal(l.anim, 'slide');
  assert.equal(l.ease, 'in-out');
  assert.throws(
    () =>
      validateVideoDoc({
        ...withLayer,
        scenes: [
          {
            ...withLayer.scenes[0],
            layers: [{ ...withLayer.scenes[0].layers![0], ease: 'bounce' }],
          },
          old.scenes[1],
        ],
      }),
    /나타남/
  );
});

test('편집기 층: board 장면은 판 배경·부분·카운트업 단계·검은 상자 자막을 돌려준다', async () => {
  const { sceneLayers } = await import('../services/layers');
  const d = doc('16:9', [{ kind: 'number', value: '27.6%', label: '다시 본 문제' }, flow]);
  d.scenes[0] = {
    ...d.scenes[0],
    captions: [{ start: 0, end: 2, text: '27.6%를 다시 봤습니다.' }],
  };
  const l = sceneLayers(d, 0);
  assert.equal(l.look, 'board');
  assert.match(l.background!, /<pattern/);
  assert.equal(l.visual!.parts.length, visualParts(d.scenes[0], d).length);
  const steps = l.visual!.counts[l.visual!.parts[0].id];
  assert.ok(steps.length >= 12 && steps.length <= 16);
  assert.equal(steps.at(-1)!.svg, l.visual!.parts[0].svg, '마지막 단계 = 최종값 그림');
  assert.match(l.captions[0].svg, /fill="#111418"/, '검은 자막 상자');
  assert.equal(sceneLayers(d, 1).visual!.parts.length, 3);
});

test('글자 요소 나타남: slide는 왼쪽에서 들어오고 이징을 따르며, 기존 fade·rise 값은 그대로', async () => {
  const { layerState, LAYER_ANIM_SECONDS, LAYER_RISE_PX } = await import('../utils/playback');
  assert.deepEqual(layerState({ start: 0, end: 3, anim: 'rise' }, LAYER_ANIM_SECONDS / 2), {
    opacity: 0.5,
    dy: LAYER_RISE_PX / 2,
    dx: 0,
  });
  assert.deepEqual(layerState({ start: 0, end: 3, anim: 'fade' }, LAYER_ANIM_SECONDS / 2), {
    opacity: 0.5,
    dy: 0,
    dx: 0,
  });
  const s = layerState({ start: 1, end: 3, anim: 'slide', ease: 'out' }, 1)!;
  assert.ok(s.dx < 0 && s.opacity === 0);
  const m = layerState(
    { start: 1, end: 3, anim: 'slide', ease: 'out' },
    1 + LAYER_ANIM_SECONDS / 2
  )!;
  assert.ok(m.opacity > 0.5, '끝이 느린 이징이라 반쯤에 절반 넘게');
  assert.equal(layerState({ start: 1, end: 3, anim: 'slide' }, 1 + LAYER_ANIM_SECONDS)!.dx, 0);
});

test('편집기 요소 고치기: setVisual로 바꾸고 지우며, 결과 문서는 검사를 통과한다', async () => {
  const { setVisual } = await import('../utils/timeline');
  const d = doc('16:9', [flow, { kind: 'card', title: '정리' }]);
  const a = setVisual(d, 0, { kind: 'list', items: ['가', '나'], numbered: true });
  assert.equal(a.scenes[0].visual!.kind, 'list');
  validateVideoDoc(a);
  assert.equal(d.scenes[0].visual, flow, '원본은 그대로');
  const b = setVisual(a, 0, null);
  assert.equal(b.scenes[0].visual, undefined);
  validateVideoDoc(b);
  assert.throws(
    () => setVisual(d, 0, { kind: 'flow', steps: [] } as unknown as SceneVisual),
    /흐름은 2~5개/
  );
});
