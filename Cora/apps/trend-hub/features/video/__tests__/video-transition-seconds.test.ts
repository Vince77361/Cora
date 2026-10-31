// 전환 시간 조절(유비 10/29): 영상 기본값과 장면마다 전환에 걸리는 초를 정하고, 뷰어·렌더·AI 수정이 같은 값을 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import {
  transitionLength,
  sceneSpan,
  visibleScenes,
  sceneEffects,
  TRANSITION_SECONDS,
} from '../utils/playback';
import { parseAiEdit, applyAiEdit, aiEditPrompt } from '../services/ai-edit';

const doc = (extra: Partial<VideoDoc> = {}): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: 'b',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'wipeup',
  scenes: [
    { id: 'a', headline: '', body: '', captions: [], narration: '', motion: 'none', seconds: 3 },
    { id: 'b', headline: '', body: '', captions: [], narration: '', motion: 'none', seconds: 3 },
    { id: 'c', headline: '', body: '', captions: [], narration: '', motion: 'none', seconds: 1 },
  ],
  ...extra,
});

test('전환 시간: 영상 기본값·장면 값을 검사하고 범위를 벗어나면 막는다', () => {
  const d = validateVideoDoc({
    ...doc({ transitionSeconds: 0.2 }),
    scenes: doc().scenes.map((s, i) => (i === 0 ? { ...s, transitionSeconds: 0.8 } : s)),
  });
  assert.equal(d.transitionSeconds, 0.2);
  assert.equal(d.scenes[0].transitionSeconds, 0.8);
  assert.throws(() => validateVideoDoc(doc({ transitionSeconds: 2 })), /전환 시간/);
  assert.throws(() => validateVideoDoc(doc({ transitionSeconds: 0.05 })), /전환 시간/);
  assert.throws(
    () =>
      validateVideoDoc({
        ...doc(),
        scenes: doc().scenes.map((s, i) => (i === 1 ? { ...s, transitionSeconds: '빠르게' } : s)),
      }),
    /2번 장면 전환 시간/
  );
});

test('전환 시간: 장면 값 > 영상 기본값 > 0.3초, 짧은 장면은 절반까지만', () => {
  assert.equal(transitionLength(doc(), 0), TRANSITION_SECONDS);
  assert.equal(transitionLength(doc({ transitionSeconds: 0.2 }), 0), 0.2);
  const d = doc({ transitionSeconds: 0.2 });
  d.scenes[0].transitionSeconds = 0.8;
  assert.equal(transitionLength(d, 0), 0.8);
  assert.equal(transitionLength(d, 1), 0.2);
  d.scenes[1].transitionSeconds = 1.2;
  assert.equal(transitionLength(d, 1), 0.5, '다음 장면(1초)의 절반');
});

test('전환 시간: 뷰어 겹침 길이·진행·부드럽게 어두워짐이 같은 값을 쓴다', () => {
  const d = doc({ transitionSeconds: 1 });
  assert.equal(sceneSpan(d, 0), 4);
  const v = visibleScenes(d, 3.5);
  assert.equal(v.length, 2);
  assert.equal(v[1].fx!.p, 0.5);
  const f = doc({ transition: 'fade', transitionSeconds: 1 });
  assert.equal(sceneEffects(f, 0, 2.5).dim, 0.5);
  assert.equal(sceneEffects(f, 1, 0.5).dim, 0.5);
});

test('AI 수정: 전환 시간을 제안하고 범위를 벗어나면 버린다', () => {
  assert.match(aiEditPrompt(doc(), 'all', '전환을 더 빠르게'), /transitionSeconds/);
  const p = parseAiEdit(
    JSON.stringify({
      scenes: [
        { i: 0, transitionSeconds: 0.2 },
        { i: 1, transitionSeconds: 9 },
      ],
    }),
    doc(),
    'all'
  );
  assert.deepEqual(p.scenes, [{ i: 0, transitionSeconds: 0.2 }]);
  assert.ok(p.dropped.some(x => /2번 전환 시간/.test(x)));
  assert.equal(applyAiEdit(doc(), p).scenes[0].transitionSeconds, 0.2);
});

test('AI 대본: 정보 전달 영상은 AI가 전환 종류·시간을 고르고, 맞지 않는 값은 버린다', async () => {
  const { validateShortsRequest, shortsPrompt, sampleShortsScript, validateShortsScript } =
    await import('../utils/shorts-script');
  const { shortsDoc } = await import('../services/shorts-ai');
  const r = validateShortsRequest({ type: 'info', topic: '벤치마크를 버린 이유', count: 4 });
  assert.match(shortsPrompt(r), /transition_seconds/);
  const { transition: _t, transitionSeconds: _s, ...base } = sampleShortsScript(r);
  const s = validateShortsScript(
    { ...base, transition: 'wipeup', transition_seconds: 0.2 },
    { type: 'info' }
  );
  assert.equal(s.transition, 'wipeup');
  assert.equal(s.transitionSeconds, 0.2);
  const d = shortsDoc(s, { brand: 'b', accent: '#205b4a' });
  assert.equal(d.transition, 'wipeup');
  assert.equal(d.transitionSeconds, 0.2);
  const bad = validateShortsScript(
    { ...base, transition: 'zoom', transition_seconds: 5 },
    { type: 'info' }
  );
  assert.equal(bad.transition, undefined);
  assert.equal(bad.transitionSeconds, undefined);
  assert.equal(shortsDoc(bad, { brand: 'b', accent: '#205b4a' }).transition, 'cut');
});

test('AI 없는 예시 대본: 레퍼런스가 빠른 영상이면 빠른 닦아내기', async () => {
  const { validateShortsRequest, sampleShortsScript } = await import('../utils/shorts-script');
  const fast = sampleShortsScript(
    validateShortsRequest({
      type: 'info',
      topic: '벤치마크를 버린 이유',
      count: 4,
      reference: { style: { palette: ['#FFE14D'], avgShot: 1.5, cuts: 10, duration: 16 } },
    })
  );
  assert.equal(fast.transition, 'wipeup');
  assert.equal(fast.transitionSeconds, 0.2);
  const calm = sampleShortsScript(
    validateShortsRequest({ type: 'info', topic: '벤치마크를 버린 이유', count: 4 })
  );
  assert.equal(calm.transition, 'wipeup');
  assert.equal(calm.transitionSeconds, 0.3);
});
