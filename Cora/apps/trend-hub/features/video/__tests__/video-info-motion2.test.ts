// 모션 확장(10/29, 레퍼런스 Remotion 영상): 통통 곡선, 튀어나옴(크기), 차오름(가로 크기), 숫자 시작값, 새 요소 검사.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ease, ffmpegEase, partState, countFrames, DELAY } from '../utils/motion';
import { validateVisual, MOTION_DEFAULTS, type VisualMotion } from '../utils/visual';

const evalFf = (expr: string) =>
  new Function('pow', 'min', 'max', 'exp', 'cos', `return ${expr};`)(
    Math.pow,
    Math.min,
    Math.max,
    Math.exp,
    Math.cos
  ) as number;

test('통통 곡선: 0에서 시작해 1을 넘었다가 1로 돌아오고, FFmpeg 식이 같은 값', () => {
  assert.equal(ease('spring', 0), 0);
  assert.equal(ease('spring', 1), 1);
  const peak = Math.max(...Array.from({ length: 101 }, (_, k) => ease('spring', k / 100)));
  assert.ok(peak > 1.08 && peak < 1.16, `최대 ${peak}`);
  for (const p of [0, 0.2, 0.35, 0.6, 1])
    assert.ok(Math.abs(evalFf(ffmpegEase('spring', String(p))) - ease('spring', p)) < 1e-9);
});

test('튀어나옴: 작게 시작해 넘쳤다 제자리, 차오름: 가로 0에서 1로', () => {
  const pop: VisualMotion = { enter: 'pop', ease: 'spring', seconds: 0.5, exit: true };
  const a = partState({
    index: 0,
    count: 1,
    motion: pop,
    local: DELAY,
    seconds: 3,
    exitNext: true,
  })!;
  assert.equal(a.scale, 0.5);
  const mid = partState({
    index: 0,
    count: 1,
    motion: pop,
    local: DELAY + 0.18,
    seconds: 3,
    exitNext: true,
  })!;
  assert.ok(mid.scale > 1, '넘침');
  assert.equal(
    partState({ index: 0, count: 1, motion: pop, local: DELAY + 0.5, seconds: 3, exitNext: true })!
      .scale,
    1
  );
  const grow: VisualMotion = { enter: 'grow', ease: 'out', seconds: 0.6, exit: true };
  assert.equal(
    partState({ index: 0, count: 1, motion: grow, local: DELAY, seconds: 3, exitNext: true })!.sx,
    0
  );
  assert.equal(
    partState({ index: 0, count: 1, motion: grow, local: DELAY + 0.6, seconds: 3, exitNext: true })!
      .sx,
    1
  );
  assert.equal(
    partState({
      index: 0,
      count: 1,
      motion: { enter: 'fade', ease: 'out', seconds: 0.4, exit: true },
      local: DELAY + 0.1,
      seconds: 3,
      exitNext: true,
    })!.scale,
    1,
    '다른 등장은 크기 그대로'
  );
  assert.equal(
    partState({
      index: 0,
      count: 1,
      motion: pop,
      local: DELAY,
      seconds: 3,
      exitNext: true,
      delay: 0.5,
    }),
    null,
    '부분 지연(✓는 카드 뒤에)'
  );
});

test('숫자 시작값: 151줄에서 0줄로 내려간다', () => {
  const f = countFrames('0줄', 0.8, '151줄');
  assert.equal(f[0].text, '151줄');
  assert.equal(f.at(-1)!.text, '0줄');
  assert.ok(f.slice(1, -1).every(x => /^\d+줄$/.test(x.text)));
});

test('새 요소 검사: 큰 글자·타일·진행 막대, 숫자 시작값과 큰 숫자, 기본 움직임', () => {
  const h = validateVisual(
    {
      kind: 'headline',
      lines: [{ text: '잠깐!', tone: 'ink' }],
      pill: '3초만 봐요',
      pillPos: 'below',
    },
    '1번 장면'
  );
  assert.equal(h.kind, 'headline');
  assert.throws(
    () => validateVisual({ kind: 'headline', lines: [] }, '1번 장면'),
    /큰 글자는 1~3줄/
  );
  assert.throws(
    () =>
      validateVisual({ kind: 'headline', lines: [{ text: '가', tone: 'rainbow' }] }, '1번 장면'),
    /색/
  );
  const t = validateVisual(
    {
      kind: 'tiles',
      items: [
        { small: '씬 1', big: '훅', tone: 'yellow', mark: 'ok' },
        { small: '씬 2', big: '본론', tone: 'mint' },
      ],
    },
    'x'
  );
  assert.equal(t.kind, 'tiles');
  assert.throws(
    () =>
      validateVisual(
        { kind: 'tiles', items: Array.from({ length: 7 }, () => ({ small: 'a', big: 'b' })) },
        'x'
      ),
    /타일은 2~6개/
  );
  const p = validateVisual(
    {
      kind: 'progress',
      items: [
        { tag: '0~1초', label: '로고 스케일업', value: 0.3 },
        { tag: '1~3초', label: '텍스트 슬라이드', value: 0.6 },
      ],
    },
    'x'
  );
  assert.equal(p.kind, 'progress');
  assert.throws(
    () =>
      validateVisual(
        {
          kind: 'progress',
          items: [
            { tag: 'a', label: 'b', value: 2 },
            { tag: 'a', label: 'b', value: 0.5 },
          ],
        },
        'x'
      ),
    /0~1/
  );
  const n = validateVisual(
    { kind: 'number', value: '0줄', label: '내가 직접 짠 코드', from: '151줄', big: true },
    'x'
  ) as { from?: string; big?: boolean };
  assert.equal(n.from, '151줄');
  assert.equal(n.big, true);
  assert.equal(MOTION_DEFAULTS.headline.enter, 'pop');
  assert.equal(MOTION_DEFAULTS.tiles.enter, 'pop');
  assert.equal(MOTION_DEFAULTS.progress.enter, 'grow');
  assert.equal(MOTION_DEFAULTS.headline.ease, 'spring');
  assert.equal(
    validateVisual(
      {
        kind: 'card',
        title: 'a',
        motion: { enter: 'pop', ease: 'spring', seconds: 0.5, exit: true },
      },
      'x'
    ).motion!.enter,
    'pop'
  );
});
