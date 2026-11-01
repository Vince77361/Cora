// 11/1 사용자 요청: 숏폼은 장면을 아주 자주 바꾼다(한 장면 2~3초, 설명이 많으면 4초까지), 30초 이내, 템포는 아주 빠르게.
// 말투는 레퍼런스(유빈이tmi·ekke·the_edit)처럼.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateShortsRequest,
  validateShortsScript,
  shortsPrompt,
  SHORTS_MAX_SCENES,
  SHORTS_DEFAULT_SCENES,
  needsSecondShot,
} from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';
import { estimateNarrationSeconds } from '../utils/narration';

test('숏폼은 15장까지(11/2 사용자), 기본 10장', () => {
  assert.equal(SHORTS_MAX_SCENES, 15);
  assert.equal(SHORTS_DEFAULT_SCENES, 10);
  assert.equal(validateShortsRequest({ topic: '가을 롱슬리브', count: 15 }).count, 15);
  assert.throws(() => validateShortsRequest({ topic: '가을 롱슬리브', count: 16 }), /3~15장/);
  assert.equal(validateShortsRequest({ topic: '가을 롱슬리브' }).count, 10);
});

test('지시문: 장면마다 한 줄 10~18자(2~3초), 레퍼런스 말투, 사진·정보 영상 모두', () => {
  for (const type of ['reel', 'info'] as const) {
    const p = shortsPrompt(validateShortsRequest({ topic: '가을 롱슬리브', count: 10, type }));
    assert.match(p, /한 장면은 보통 2~3초/);
    assert.match(p, /10~18자/);
    assert.match(p, /4초까지/);
    assert.match(p, /전체 30초 이내/);
    assert.match(p, /반말|과거형/);
    assert.doesNotMatch(p, /구어체 존댓말/);
    assert.doesNotMatch(p, /20~50자|40~90자/);
  }
});

test('지시문: 그림은 실제로 찍은 사진처럼, 일러스트·3D·그래픽 금지, 앞 장면과 거리·각도를 바꾼다', () => {
  const p = shortsPrompt(
    validateShortsRequest({ topic: '가을 롱슬리브', count: 10, type: 'reel' })
  );
  assert.match(p, /실제로 찍은 사진/);
  assert.match(p, /일러스트·3D/);
  assert.match(p, /거리나 각도를 바꿔/);
  assert.match(p, /candid/);
});

test('4초 넘게 읽히는 줄만 두 번째 사진을 쓴다(사진 한 장은 4초까지)', () => {
  assert.equal(needsSecondShot('내 나이 고3'), false);
  const mid = '오사카까지 자켓 하나 사러 다녀왔다';
  assert.ok(estimateNarrationSeconds(mid) > 2 && estimateNarrationSeconds(mid) <= 4);
  assert.equal(needsSecondShot(mid), false);
  const long =
    '그렇게 아무도 모르게 혼자서 일본 오사카까지 그 자켓 하나 사러 다녀왔는데 품절이었다';
  assert.ok(estimateNarrationSeconds(long) > 4);
  assert.equal(needsSecondShot(long), true);
});

test('한 줄 장면 11개로 만든 숏폼은 장면마다 2~3초 남짓, 빠른 목소리(1.15배)', () => {
  const lines = Array.from({ length: 11 }, (_, i) => `${i + 1}번째로 *알게 된* 사실`);
  const script = validateShortsScript(
    {
      type: 'reel',
      title: '흔하지 않은 / 롱슬리브 11개',
      kicker: '',
      visual_style: 'candid iPhone photo, natural light',
      scenes: lines.map(n => ({ narration: n, image_prompt: 'a person folding a shirt' })),
      facts: [],
    },
    { count: 11, type: 'reel' }
  );
  const doc = shortsDoc(script, { brand: '책방', accent: '#205b4a' });
  assert.equal(doc.scenes.length, 11);
  for (const s of doc.scenes) assert.ok(s.seconds >= 2 && s.seconds <= 3.5, String(s.seconds));
  assert.deepEqual(doc.voice, { name: 'alloy', speed: 1.15 });
  assert.ok(doc.scenes.reduce((n, s) => n + s.seconds, 0) <= 30);
});

test('숏폼 장면 사이 여백은 짧게(장면 끝 0.15초, 문장 사이 0.08초)', async () => {
  const { SHORT_SCENE_TAIL, SHORT_SENTENCE_GAP } = await import('../render/scene-video');
  assert.equal(SHORT_SCENE_TAIL, 0.15);
  assert.equal(SHORT_SENTENCE_GAP, 0.08);
});

test('장이 많으면(12장 이상) 줄을 더 짧게 써서 30초 근처로', () => {
  const many = shortsPrompt(
    validateShortsRequest({ topic: '가을 롱슬리브', count: 15, type: 'reel' })
  );
  assert.match(many, /장이 많으니 narration은 공백 빼고 8~12자/);
  const few = shortsPrompt(
    validateShortsRequest({ topic: '가을 롱슬리브', count: 10, type: 'reel' })
  );
  assert.doesNotMatch(few, /8~12자/);
});
