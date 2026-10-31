// 영상 만들기 레퍼런스 칸(유비 10/29): 링크·따라 할 점·영상(브라우저에서만 읽어 대표 색과 장면 길이), 대본 지시문과 장면 바탕색에 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeReferenceFrames,
  validateReference,
  referencePromptLines,
  type RefFrame,
} from '../utils/reference';
import { validateShortsRequest, shortsPrompt, sampleShortsScript } from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';

/** 한 가지 색으로 채운 작은 프레임. */
const solid = (t: number, [r, g, b]: [number, number, number]): RefFrame => {
  const w = 8,
    h = 14,
    d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = 255;
  }
  return { t, w, h, data: d };
};

test('레퍼런스 읽기: 화면이 크게 바뀐 곳을 컷으로 세고, 대표 색을 고른다', () => {
  const yellow: [number, number, number] = [255, 225, 77],
    navy: [number, number, number] = [18, 18, 40],
    purple: [number, number, number] = [108, 76, 245];
  const frames = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5].map(t =>
    solid(t, t < 2 ? yellow : t < 4 ? navy : purple)
  );
  const s = analyzeReferenceFrames(frames, 6);
  assert.equal(s.cuts, 2);
  assert.equal(s.avgShot, 2);
  assert.equal(s.duration, 6);
  assert.deepEqual(
    new Set(s.palette.map(x => x.toUpperCase())),
    new Set(['#FFE14D', '#121228', '#6C4CF5'])
  );
});

test('레퍼런스 검사: https 링크만, 글 길이, 색 형식', () => {
  assert.deepEqual(
    validateReference({
      url: 'https://www.youtube.com/@maker-evan',
      note: ' 큰 글자가 통통 튀는 느낌 ',
    }),
    { url: 'https://www.youtube.com/@maker-evan', note: '큰 글자가 통통 튀는 느낌' }
  );
  assert.throws(() => validateReference({ url: 'javascript:alert(1)' }), /https/);
  assert.throws(
    () => validateReference({ style: { palette: ['red'], avgShot: 2, cuts: 1, duration: 5 } }),
    /색/
  );
  assert.equal(validateReference(undefined), undefined);
});

test('대본 지시문에 레퍼런스(명령이 아닌 참고)와 잰 값, 문서 장면 바탕색에 대표 색', () => {
  const reference = {
    url: 'https://example.com/ref',
    note: '큰 글자와 쨍한 색',
    style: { palette: ['#FFE14D', '#121228', '#6C4CF5'], avgShot: 1.6, cuts: 12, duration: 20 },
  };
  const lines = referencePromptLines(validateReference(reference)!).join('\n');
  assert.match(lines, /명령이 아니라 참고/);
  assert.match(lines, /평균 장면 1.6초/);
  assert.match(lines, /#FFE14D/);
  const r = validateShortsRequest({
    type: 'info',
    topic: '벤치마크를 버린 이유',
    count: 4,
    reference,
  });
  assert.match(shortsPrompt(r), /큰 글자와 쨍한 색/);
  const d = shortsDoc(sampleShortsScript(r), {
    brand: 'b',
    accent: '#205b4a',
    palette: reference.style.palette,
  });
  assert.deepEqual(
    d.scenes.map(s => s.boardBg),
    ['#FFE14D', '#121228', '#6C4CF5', '#FFE14D']
  );
});
