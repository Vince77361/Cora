// 11/2: 데모 숏츠가 다섯 번째 항목으로 끝나 저장·팔로우 권유가 빠졌다. 마지막 장면은 마무리 권유 한 줄이어야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateShortsRequest, shortsPrompt, hasEndingCall } from '../utils/shorts-script';

test('지시문: 숏폼 마지막 장면은 저장·팔로우·방문 권유, 목록은 그 앞에서 끝낸다', () => {
  for (const type of ['reel', 'info'] as const) {
    const p = shortsPrompt(validateShortsRequest({ topic: '가을 롱슬리브', count: 10, type }));
    assert.match(p, /마지막 장면은 꼭 저장·팔로우·방문 권유/);
    assert.match(p, /목록·순위는 그 앞 장면에서 끝낸다/);
  }
});

test('마지막 장면이 권유로 끝났는지 알아본다', () => {
  const scenes = (last: string) => ({
    scenes: [{ narration: '가을 롱슬리브' }, { narration: last }],
  });
  assert.equal(hasEndingCall(scenes('다섯 번째는 *니트* 같은 롱슬리브')), false);
  assert.equal(hasEndingCall(scenes('*저장*해 두고 하나씩 꺼내 입어')), true);
  assert.equal(hasEndingCall(scenes('다음 편은 *팔로우*하고 봐')), true);
  assert.equal(hasEndingCall(scenes('성수 매장 *들러* 봐')), true);
  assert.equal(hasEndingCall({ scenes: [] }), false);
});
