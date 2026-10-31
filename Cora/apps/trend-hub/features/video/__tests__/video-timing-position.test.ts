// 낭독 장면 시간(말 시작·끝 여유), 영상 앞 자르기, 자막 위치 끌기(영상 전체): 문서 검사·타임라인 계산·렌더·그림 자리.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { holdScene, leadScene, trimVideoStart } from '../utils/timeline';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { magazineLayout } from '../render/magazine';
import { captionSvg } from '../render/scene-frame';

const doc = (): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: 'b',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  scenes: [
    {
      id: 'a',
      headline: '',
      body: '',
      narration: '첫 문장입니다.',
      captions: [{ start: 0, end: 1.5, text: '첫 문장입니다.' }],
      motion: 'zoom',
      seconds: 2,
      layers: [
        {
          id: 't',
          kind: 'text',
          text: '제목',
          start: 0,
          end: 2,
          x: 0.1,
          y: 0.05,
          w: 0.8,
          anim: 'none',
          size: 60,
          weight: 700,
          color: '#ffffff',
          align: 'center',
          lineHeight: 1.2,
          letterSpacing: 0,
        },
      ],
    },
    {
      id: 'b',
      headline: '',
      body: '',
      narration: '',
      captions: [{ start: 0, end: 2, text: '자막' }],
      motion: 'zoom',
      seconds: 4,
      video: { source: '11111111-2222-4333-8444-555555555555', start: 1, end: 9 },
    },
  ],
});

test('끝 여유: 음성 부분은 그대로, 0~10초만 늘고 줄며, 끝까지 가던 요소도 같이 늘어난다', () => {
  let d = holdScene(doc(), 0, 3.5);
  assert.equal(d.scenes[0].seconds, 3.5);
  assert.equal(d.scenes[0].hold, 1.5);
  assert.equal(d.scenes[0].layers![0].end, 3.5);
  d = holdScene(d, 0, 1);
  assert.equal(d.scenes[0].seconds, 2, '음성보다 짧게는 안 된다');
  assert.equal(d.scenes[0].hold, undefined);
  assert.equal(holdScene(doc(), 0, 20).scenes[0].hold, 10);
  validateVideoDoc(holdScene(doc(), 0, 4));
});

test('말 시작: 자막이 같이 움직이고 장면 길이도 그만큼, 0~3초', () => {
  let d = leadScene(doc(), 0, 0.5);
  assert.equal(d.scenes[0].lead, 0.5);
  assert.equal(d.scenes[0].seconds, 2.5);
  assert.deepEqual(d.scenes[0].captions[0], { start: 0.5, end: 2, text: '첫 문장입니다.' });
  assert.equal(d.scenes[0].layers![0].end, 2.5);
  d = leadScene(d, 0, 9);
  assert.equal(d.scenes[0].lead, 3);
  assert.equal(d.scenes[0].seconds, 5);
  d = leadScene(d, 0, -1);
  assert.equal(d.scenes[0].lead, undefined);
  assert.equal(d.scenes[0].seconds, 2);
  assert.equal(d.scenes[0].captions[0].start, 0);
  validateVideoDoc(leadScene(doc(), 0, 1));
});

test('영상 앞 자르기: 클립 시작이 뒤로, 낭독이 없으면 장면도 그만큼 짧아진다', () => {
  const d = trimVideoStart(doc(), 1, 1.5);
  assert.equal(d.scenes[1].video!.start, 2.5);
  assert.equal(d.scenes[1].seconds, 2.5);
  const fast = doc();
  fast.scenes[1] = {
    ...fast.scenes[1],
    video: { source: '11111111-2222-4333-8444-555555555555', start: 1, end: 9, speed: 2 },
  };
  assert.equal(trimVideoStart(fast, 1, 1).scenes[1].video!.start, 3, '2배속이면 원본 2초');
  const narrated = doc();
  narrated.scenes[1] = { ...narrated.scenes[1], narration: '말' };
  assert.equal(trimVideoStart(narrated, 1, 1).scenes[1].seconds, 4, '낭독 장면은 길이 그대로');
  assert.equal(trimVideoStart(doc(), 1, 99).scenes[1].video!.start, 8.5, '끝 0.5초 앞까지만');
});

test('문서 검사: 말 시작·끝 여유 범위, 자막 위치 0.05~0.95', () => {
  const d = doc();
  assert.throws(
    () => validateVideoDoc({ ...d, scenes: [{ ...d.scenes[0], lead: 4 }, d.scenes[1]] }),
    /말 시작은 0~3초/
  );
  assert.throws(
    () => validateVideoDoc({ ...d, scenes: [{ ...d.scenes[0], hold: 11 }, d.scenes[1]] }),
    /끝 여유는 0~10초/
  );
  assert.deepEqual(validateVideoDoc({ ...d, captionPos: { x: 0.5, y: 0.3 } }).captionPos, {
    x: 0.5,
    y: 0.3,
  });
  assert.throws(() => validateVideoDoc({ ...d, captionPos: { x: 0.5, y: 1 } }), /자막 위치/);
});

test('자막 위치: 기본·매거진·숏폼 모두 옮긴 자리를 가운데로 그린다', () => {
  const d = { ...doc(), captionPos: { x: 0.3, y: 0.25 } };
  assert.match(captionSvg('자막', d.captionStyle, d, []), /<rect x="\d+" y="(\d+)"/);
  const y = Number(
    /<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/
      .exec(captionSvg('자막', d.captionStyle, d, []))!
      .slice(2)
      .map(Number)
      .reduce((a, b, i) => (i === 0 ? a + b : i === 2 ? a + b / 2 : a), 0)
  );
  assert.ok(Math.abs(y - 1920 * 0.25) < 2, `세로 가운데 ${y}`);
  const lay = magazineLayout(d.scenes[0], { ...d, look: 'magazine', format: 'short' }, 0);
  assert.equal(lay.captionY, 480);
  assert.equal(lay.captionX, 324);
});

test('렌더: 말 시작만큼 늦게 말하고 자막도 늦게, 끝 여유만큼 장면이 길어진다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-timing-'));
  try {
    const base = doc();
    base.scenes[1] = { ...base.scenes[1], video: undefined };
    const plain = await renderSceneVideo(base, {
      dir: path.join(root, 'a'),
      tts: syntheticTts(),
      preview: true,
    });
    const d = { ...base, scenes: [{ ...base.scenes[0], lead: 0.5, hold: 1 }, base.scenes[1]] };
    const r = await renderSceneVideo(d, {
      dir: path.join(root, 'b'),
      tts: syntheticTts(),
      preview: true,
    });
    assert.equal(r.scenes[0].seconds, Math.round((plain.scenes[0].seconds + 1.5) * 100) / 100);
    assert.equal(r.scenes[0].captions[0].start, plain.scenes[0].captions[0].start + 0.5);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
