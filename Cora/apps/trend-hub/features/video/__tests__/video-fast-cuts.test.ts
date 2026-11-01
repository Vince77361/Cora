// 11/1 사용자 요청: 숏폼은 장면을 아주 자주 바꾼다(한 장면 2~3초), 말투는 레퍼런스(유빈이tmi·ekke·the_edit)처럼.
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

test('숏폼은 20장까지, 기본 12장(한 장 2~3초로 30초 안팎)', () => {
  assert.equal(SHORTS_MAX_SCENES, 20);
  assert.equal(SHORTS_DEFAULT_SCENES, 12);
  assert.equal(validateShortsRequest({ topic: '가을 롱슬리브', count: 20 }).count, 20);
  assert.throws(() => validateShortsRequest({ topic: '가을 롱슬리브', count: 21 }), /3~20장/);
  assert.equal(validateShortsRequest({ topic: '가을 롱슬리브' }).count, 12);
});

test('지시문: 장면마다 한 줄 10~18자(2~3초), 레퍼런스 말투, 사진·정보 영상 모두', () => {
  for (const type of ['reel', 'info'] as const) {
    const p = shortsPrompt(validateShortsRequest({ topic: '가을 롱슬리브', count: 12, type }));
    assert.match(p, /한 장면은 2~3초/);
    assert.match(p, /10~18자/);
    assert.match(p, /반말|과거형/);
    assert.doesNotMatch(p, /구어체 존댓말/);
    assert.doesNotMatch(p, /20~50자|40~90자/);
  }
});

test('지시문: 그림은 실제로 찍은 사진처럼, 일러스트·3D·그래픽 금지, 앞 장면과 거리·각도를 바꾼다', () => {
  const p = shortsPrompt(
    validateShortsRequest({ topic: '가을 롱슬리브', count: 12, type: 'reel' })
  );
  assert.match(p, /실제로 찍은 사진/);
  assert.match(p, /일러스트·3D/);
  assert.match(p, /거리나 각도를 바꿔/);
  assert.match(p, /candid/);
});

test('긴 줄(3초 넘게 읽힘)만 두 번째 사진을 쓴다', () => {
  assert.equal(needsSecondShot('내 나이 고3'), false);
  const long = '그렇게 아무도 모르게 혼자서 일본 오사카까지 그 자켓 하나 사러 다녀왔다';
  assert.ok(estimateNarrationSeconds(long) > 3);
  assert.equal(needsSecondShot(long), true);
});

test('한 줄 장면 20개로 만든 숏폼은 장면마다 2~3초 남짓이고 60초 제한에 걸리지 않는다', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `${i + 1}번째로 *알게 된* 사실`);
  const script = validateShortsScript(
    {
      type: 'reel',
      title: '흔하지 않은 / 롱슬리브 11개',
      kicker: '',
      visual_style: 'candid iPhone photo, natural light',
      scenes: lines.map(n => ({ narration: n, image_prompt: 'a person folding a shirt' })),
      facts: [],
    },
    { count: 20, type: 'reel' }
  );
  const doc = shortsDoc(script, { brand: '책방', accent: '#205b4a' });
  assert.equal(doc.scenes.length, 20);
  for (const s of doc.scenes) assert.ok(s.seconds >= 2 && s.seconds <= 3.5, String(s.seconds));
});
