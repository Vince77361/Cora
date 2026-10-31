// D41 렌더 진행: 장면마다 1/n…n/n, 마무리 단계, 사용자·문서별로만 읽힌다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressText } from '../utils/render-progress-text';
import {
  setRenderProgress,
  getRenderProgress,
  clearRenderProgress,
} from '../services/render-progress';

test('진행 문장과 막대 비율', () => {
  assert.deepEqual(progressText(null, 3), { text: '준비 중 · 경과 3초', percent: 0 });
  assert.equal(
    progressText({ done: 2, total: 6, stage: '장면 3/6 렌더 중' }, 12).text,
    '장면 3/6 렌더 중 · 경과 12초'
  );
  assert.equal(progressText({ done: 6, total: 6, stage: '마무리' }, 20).percent, 100);
});
test('진행 상태는 같은 사용자·문서로만 읽히고 끝나면 지운다', () => {
  setRenderProgress('u1', 'd1', { done: 1, total: 6, stage: '장면 2/6 렌더 중' }, 1000);
  setRenderProgress('u1', 'd1', { done: 2, total: 6, stage: '장면 3/6 렌더 중' }, 2000);
  assert.deepEqual(getRenderProgress('u1', 'd1'), {
    done: 2,
    total: 6,
    stage: '장면 3/6 렌더 중',
    since: 1000,
  });
  assert.equal(getRenderProgress('u2', 'd1'), null);
  clearRenderProgress('u1', 'd1');
  assert.equal(getRenderProgress('u1', 'd1'), null);
});
