// 정보 전달 영상: 화면 요소 검사와 움직임 계산식(이징·스태거·카운트업·마키·FFmpeg 식). 뷰어와 렌더가 같은 값을 쓰는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVisual, MOTION_DEFAULTS, cardFallback, type VisualMotion } from '../utils/visual';
import {
  ease,
  partState,
  parseCount,
  countFrames,
  ffmpegEase,
  marqueeOffset,
  SLIDE,
  DELAY,
  IN,
  OUT,
} from '../utils/motion';

/** FFmpeg 식을 JS로 계산(pow·min·max만 쓰는 식). */
const evalFf = (expr: string) =>
  new Function('pow', 'min', 'max', `return ${expr};`)(Math.pow, Math.min, Math.max) as number;

test('이징: 시작·끝·가운데, FFmpeg 식이 같은 값', () => {
  assert.equal(ease('out', 0.5), 1 - Math.pow(0.5, 3));
  assert.equal(ease('linear', 0.3), 0.3);
  assert.equal(ease('in', 0), 0);
  assert.equal(ease('in-out', 1), 1);
  assert.equal(ease('in', 0.5), Math.pow(0.5, 3));
  assert.ok(Math.abs(ease('in-out', 0.5) - 0.5) < 1e-9);
  assert.equal(ffmpegEase('out', 'X'), '1-pow(1-(X),3)');
  for (const e of ['in', 'out', 'in-out', 'linear'] as const)
    for (const p of [0, 0.2, 0.5, 0.8, 1])
      assert.ok(Math.abs(evalFf(ffmpegEase(e, String(p))) - ease(e, p)) < 1e-9, `${e} ${p}`);
});

test('숫자 읽기와 카운트업 단계: 단위·쉼표·소수 자리 유지, 읽을 수 없으면 null', () => {
  assert.deepEqual(parseCount('27.6%'), { prefix: '', number: 27.6, decimals: 1, suffix: '%' });
  assert.equal(parseCount('4,500원')!.number, 4500);
  assert.deepEqual(parseCount('약 3배'), { prefix: '약 ', number: 3, decimals: 0, suffix: '배' });
  assert.equal(parseCount('없음'), null);
  const f = countFrames('27.6%');
  assert.ok(f.length >= 12 && f.length <= 16, `${f.length}`);
  assert.equal(f.at(-1)!.text, '27.6%');
  assert.equal(f[0].text, '0.0%');
  assert.ok(f.every((x, i) => i === 0 || x.t > f[i - 1].t));
  assert.ok(f.at(-1)!.t <= 0.8 + 1e-9);
  assert.ok(
    countFrames('4,500원')
      .slice(1, -1)
      .some(x => /\d,\d{3}원$/.test(x.text)),
    '중간 값도 천 단위 쉼표'
  );
  assert.deepEqual(countFrames('없음'), [{ t: 0, text: '없음' }], '숫자가 없으면 그대로 한 장');
});

const stagger: VisualMotion = { enter: 'stagger', ease: 'out', seconds: IN, exit: true };
test('스태거: 짧은 장면에서도 마지막 부분이 끝 0.3초 전까지 다 나온다', () => {
  const last = partState({
    index: 4,
    count: 5,
    motion: stagger,
    local: 1 - OUT - 1e-6,
    seconds: 1,
    exitNext: true,
  })!;
  assert.equal(last.opacity, 1);
  const before = partState({
    index: 0,
    count: 5,
    motion: stagger,
    local: DELAY / 2,
    seconds: 1,
    exitNext: true,
  });
  assert.ok(before === null || before.opacity === 0);
  const long = partState({
    index: 1,
    count: 3,
    motion: stagger,
    local: DELAY + 0.15 + IN / 2,
    seconds: 6,
    exitNext: true,
  })!;
  assert.ok(long.opacity > 0 && long.opacity < 1, '긴 장면은 기본 간격 0.15초');
});

test('사라짐: 끝 0.3초 동안 흐려지고, 다음 장면이 같은 종류면 그대로', () => {
  const fade: VisualMotion = { enter: 'fade', ease: 'out', seconds: IN, exit: true };
  const out = partState({
    index: 0,
    count: 1,
    motion: fade,
    local: 3 - 0.15,
    seconds: 3,
    exitNext: false,
  })!;
  assert.ok(out.opacity > 0 && out.opacity < 1);
  assert.equal(
    partState({ index: 0, count: 1, motion: fade, local: 3 - 0.15, seconds: 3, exitNext: true })!
      .opacity,
    1
  );
  assert.equal(
    partState({
      index: 0,
      count: 1,
      motion: { ...fade, exit: false },
      local: 3 - 0.15,
      seconds: 3,
      exitNext: false,
    })!.opacity,
    1,
    '사라지기 끔'
  );
});

test('슬라이드인: 방향만큼 밀려 있다가 제자리로, 카운트업 진행률', () => {
  const slide: VisualMotion = { enter: 'slide', ease: 'out', seconds: IN, dir: 'left', exit: true };
  const s0 = partState({
    index: 0,
    count: 1,
    motion: slide,
    local: DELAY,
    seconds: 3,
    exitNext: true,
  })!;
  assert.equal(s0.dx, -SLIDE);
  assert.equal(s0.dy, 0);
  const s1 = partState({
    index: 0,
    count: 1,
    motion: slide,
    local: DELAY + IN,
    seconds: 3,
    exitNext: true,
  })!;
  assert.equal(s1.dx, 0);
  const up = partState({
    index: 0,
    count: 1,
    motion: { ...slide, dir: 'up' },
    local: DELAY,
    seconds: 3,
    exitNext: true,
  })!;
  assert.equal(up.dy, -SLIDE, 'dir은 들어오는 쪽: 위에서 내려온다');
  const down = partState({
    index: 0,
    count: 1,
    motion: { ...slide, dir: 'down' },
    local: DELAY,
    seconds: 3,
    exitNext: true,
  })!;
  assert.equal(down.dy, SLIDE, '아래에서 올라온다');
  const c = partState({
    index: 0,
    count: 1,
    motion: { enter: 'countup', ease: 'out', seconds: 0.8, exit: true },
    local: DELAY + 0.4,
    seconds: 3,
    exitNext: true,
  })!;
  assert.ok(c.progress > 0.5 && c.progress < 1);
});

test('마키: 띠 반 폭마다 되풀이', () => {
  assert.equal(marqueeOffset(0, 2000, 1000), 0);
  const a = marqueeOffset(1, 2000, 1000),
    b = marqueeOffset(1 + 1000 / (1000 * 0.12), 2000, 1000);
  assert.ok(a > 0 && a < 1000);
  assert.ok(Math.abs(b - a) < 1e-6, '반 폭만큼 흐르면 같은 자리');
});

test('요소 검사: 종류·개수·글자 수, 맞지 않으면 알기 쉬운 오류, 기본 움직임', () => {
  assert.throws(
    () => validateVisual({ kind: 'flow', steps: [{ title: '가' }] }, '1번 장면'),
    /흐름은 2~5개/
  );
  assert.throws(
    () =>
      validateVisual(
        {
          kind: 'compare',
          columns: ['A', 'B'],
          rows: [
            { label: '순위', left: '가나다라마바사아자', right: '2' },
            { label: 'b', left: '1', right: '2' },
          ],
        },
        '1번 장면'
      ),
    /8자/
  );
  assert.throws(() => validateVisual({ kind: 'nope' }, '1번 장면'), /종류/);
  const v = validateVisual({ kind: 'number', value: '27.6%', label: '다시 본 문제' }, '1번 장면');
  assert.equal(v.kind, 'number');
  assert.equal(v.motion, undefined, '움직임을 안 주면 기본값을 쓴다(문서에는 저장하지 않음)');
  assert.equal(MOTION_DEFAULTS.number.enter, 'countup');
  assert.equal(MOTION_DEFAULTS.ticker.enter, 'marquee');
  assert.equal(MOTION_DEFAULTS.flow.enter, 'stagger');
  assert.deepEqual(cardFallback('  핵심어  '), { kind: 'card', title: '핵심어' });
  assert.equal(
    validateVisual(
      {
        kind: 'card',
        title: '제목',
        motion: { enter: 'slide', ease: 'in-out', seconds: 0.5, dir: 'up', exit: false },
      },
      'x'
    ).motion!.dir,
    'up'
  );
  assert.throws(
    () =>
      validateVisual(
        {
          kind: 'card',
          title: '제목',
          motion: { enter: 'spin', ease: 'out', seconds: 0.5, exit: true },
        },
        'x'
      ),
    /움직임/
  );
});

test('앞 장면이 같은 종류 요소면 다음 장면 요소는 처음부터 보인다(깜박이지 않게), 카운트업 값은 그대로 올라간다', () => {
  const fade: VisualMotion = {
    enter: 'stagger',
    ease: 'out',
    seconds: IN,
    dir: 'left',
    exit: true,
  };
  const s = partState({
    index: 2,
    count: 3,
    motion: fade,
    local: 0,
    seconds: 3,
    exitNext: true,
    fromSame: true,
  })!;
  assert.equal(s.opacity, 1);
  assert.equal(s.dx, 0);
  const c = partState({
    index: 0,
    count: 1,
    motion: { enter: 'countup', ease: 'out', seconds: 0.8, exit: true },
    local: DELAY + 0.4,
    seconds: 3,
    exitNext: true,
    fromSame: true,
  })!;
  assert.equal(c.opacity, 1);
  assert.ok(c.progress > 0.5 && c.progress < 1);
  assert.equal(
    partState({ index: 0, count: 1, motion: fade, local: 0, seconds: 3, exitNext: true }),
    null,
    '같은 종류가 아니면 예전처럼 나타나기 전'
  );
});
