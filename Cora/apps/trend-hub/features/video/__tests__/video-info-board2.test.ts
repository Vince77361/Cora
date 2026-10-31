// 모션 확장 그리기: 장면 바탕색(흰 판 대신 전체 색), 큰 글자·타일·진행 막대 부분, 큰 숫자, 위로 밀기 전환.
import { test } from 'node:test';
import { readSource } from '../../../tests/support/source-text';
import assert from 'node:assert/strict';
import { validateVideoDoc, type VideoDoc, type VideoScene } from '../utils/scene-doc';
import { visualParts, boardBackgroundSvg, minFontPx, boardRect } from '../render/visual';
import { transitionStyle, XFADE } from '../utils/playback';
import type { SceneVisual } from '../utils/visual';

const scene = (visual: SceneVisual, extra: Partial<VideoScene> = {}): VideoScene => ({
  id: 's',
  headline: '',
  body: '',
  captions: [],
  narration: '',
  motion: 'none',
  seconds: 3,
  visual,
  ...extra,
});
const doc = (scenes: VideoScene[]): VideoDoc => ({
  ratio: '9:16',
  format: 'short',
  font: 'pretendard',
  brand: 'b',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'slideup',
  look: 'board',
  scenes: scenes.length > 1 ? scenes : [...scenes, { ...scenes[0], id: 's2' }],
});

test('장면 바탕색: 흰 판 대신 화면 전체를 그 색으로, 문서 검사', () => {
  const d = doc([
    scene({ kind: 'headline', lines: [{ text: '잠깐!', tone: 'ink' }] }, { boardBg: '#FFE14D' }),
  ]);
  const bg = boardBackgroundSvg(d, d.scenes[0]);
  assert.match(bg, /fill="#FFE14D"/i);
  assert.doesNotMatch(bg, /fill="#ffffff"/i, '흰 판 없음');
  assert.match(
    boardBackgroundSvg(d, { ...d.scenes[0], boardBg: undefined }),
    /fill="#ffffff"/i,
    '바탕색이 없으면 흰 판'
  );
  assert.equal(validateVideoDoc(d).scenes[0].boardBg, '#FFE14D');
  assert.throws(
    () => validateVideoDoc(doc([scene({ kind: 'card', title: 'a' }, { boardBg: 'yellow' })])),
    /바탕색/
  );
  assert.equal(validateVideoDoc(d).transition, 'slideup');
});

test('큰 글자: 줄마다 부분(+알약), 크고 최소 글자 이상, 줄 색', () => {
  const d = doc([
    scene(
      {
        kind: 'headline',
        lines: [
          { text: '이 영상', tone: 'white' },
          { text: '전부', tone: 'yellow' },
        ],
        pill: '(진짜로)',
        pillPos: 'below',
      },
      { boardBg: '#0b0b0d' }
    ),
  ]);
  const p = visualParts(d.scenes[0], d);
  assert.equal(p.length, 3);
  assert.ok(p[0].y < p[1].y && p[1].y < p[2].y);
  assert.ok(p[0].fontPx >= minFontPx(d) * 2, '큰 글자');
  assert.ok(p.every(x => x.fontPx >= minFontPx(d) - 0.01));
  assert.match(p[1].svg, /#FFE14D/i, '노란 줄');
});

test('타일: 카드 다음에 ✓·✗가 하나씩(지연), 진행 막대는 줄마다 이름표와 차오르는 막대(왼쪽 기준)', () => {
  const d = doc([
    scene({
      kind: 'tiles',
      items: [
        { small: '씬 1', big: '훅', tone: 'yellow', mark: 'ok' },
        { small: '씬 2', big: '본론', tone: 'mint', mark: 'ok' },
        { small: '씬 3', big: '증거', tone: 'blue', mark: 'fail' },
        { small: '씬 4', big: '마무리', tone: 'purple' },
      ],
    }),
  ]);
  const p = visualParts(d.scenes[0], d),
    tiles = p.filter(x => !x.delay),
    marks = p.filter(x => x.delay);
  assert.equal(tiles.length, 4);
  assert.equal(marks.length, 3);
  assert.ok(
    marks.every((m, k) => m.enter === 'pop' && (k === 0 || m.delay! > marks[k - 1].delay!))
  );
  assert.ok(Math.min(...marks.map(m => m.delay!)) >= 0.15 * 3 + 0.5, '카드가 다 나온 뒤');
  const r = boardRect(d);
  assert.ok(tiles.every(x => x.x >= r.x - 1 && x.x + x.w <= r.x + r.w + 1));
  const pr = visualParts(
    scene({
      kind: 'progress',
      items: [
        { tag: '0~1초', label: '로고 스케일업', value: 0.3 },
        { tag: '1~3초', label: '텍스트 슬라이드', value: 0.6 },
      ],
    }),
    d
  );
  const fills = pr.filter(x => x.anchor === 'left');
  assert.equal(fills.length, 2);
  assert.ok(fills[1].w > fills[0].w, '값이 크면 막대가 길다');
  assert.ok(pr.filter(x => x.anchor !== 'left').every(x => x.enter === 'fade'));
});

test('큰 숫자: 링 없이 크게, 위에 작은 이름표', () => {
  const d = doc([
    scene(
      { kind: 'number', value: '0줄', from: '151줄', label: '내가 직접 짠 코드', big: true },
      { boardBg: '#6C4CF5' }
    ),
  ]);
  const p = visualParts(d.scenes[0], d);
  assert.equal(p[0].role, 'count');
  assert.doesNotMatch(p[0].svg, /stroke-dasharray/, '링 없음');
  assert.ok(p[0].fontPx >= minFontPx(d), '이름표도 최소 크기');
});

test('위로 밀기 전환: 뷰어는 세로로, 렌더는 xfade slideup', () => {
  assert.equal(XFADE.slideup, 'slideup');
  assert.match(
    transitionStyle({ kind: 'slideup', role: 'in', p: 0.25 } as never).transform!,
    /translateY\(75%\)/
  );
  assert.match(
    transitionStyle({ kind: 'slideup', role: 'out', p: 0.25 } as never).transform!,
    /translateY\(-25%\)/
  );
});

test('모든 장면 전환에 타임라인 이름표가 있다(없으면 편집기가 멈춘다)', async () => {
  const { TRANSITIONS } = await import('../utils/scene-doc');
  const src = readSource(new URL('../components/nle/timeline.tsx', import.meta.url)),
    line = src.split('\n').find(l => l.includes('export const TRANSITION_LABELS'))!;
  for (const t of TRANSITIONS) assert.match(line, new RegExp(`\\['${t}',`), `${t} 이름표`);
});

test('자막을 입히지 않는 세로 영상은 판을 화면 65%까지 넓힌다(자막 자리가 필요 없음)', () => {
  const base = { ratio: '9:16' as const, format: 'short' as const };
  const withCap = boardRect(base),
    noCap = boardRect({ ...base, burnCaptions: false });
  assert.ok(withCap.y + withCap.h <= 1920 * 0.56);
  assert.ok(Math.abs(noCap.y + noCap.h - 1920 * 0.65) < 2);
  assert.equal(noCap.y, withCap.y);
});

test('위로 닦아내기: 앞 장면은 그대로 두고 새 장면이 아래부터 드러난다(뷰어 잘라내기, 렌더 xfade wipeup)', () => {
  assert.equal((XFADE as Record<string, string>).wipeup, 'wipeup');
  assert.equal(
    transitionStyle({ kind: 'wipeup', role: 'in', p: 0.25 } as never).clipPath,
    'inset(75% 0 0 0)'
  );
  assert.deepEqual(
    transitionStyle({ kind: 'wipeup', role: 'out', p: 0.25 } as never),
    {},
    '앞 장면은 움직이지 않는다'
  );
});
