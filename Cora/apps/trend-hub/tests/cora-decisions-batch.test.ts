// 2차 설계 결정 묶음 시험: D38 기획 의도 한 줄, D83 최근 의견 5개, D24·D64 게시물 모형·캡션 글자 수, D72 구성표 복사
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { planAngleLine } from '../components/cora/campaign-planner';
import { defaultFeedbackSelection } from '../components/cora/campaign-content-feedback';
import {
  foldCaption,
  captionCount,
  PostMockup,
  CAPTION_FOLD,
} from '../components/cora/post-mockup';
import { outlineText } from '../components/cora/copy-button';

test('D38: 후보 카드 머리는 첫 문장 한 줄, 60자를 넘으면 줄임', () => {
  assert.equal(planAngleLine('점심 5분 픽업을 강조. 둘째 문장'), '점심 5분 픽업을 강조.');
  assert.equal(Array.from(planAngleLine('가'.repeat(80))).length, 60);
  assert.equal(planAngleLine(''), '');
});
test('D83: 처음 확인하면 최근 의견 5개를 고른다', () => {
  const e = Array.from({ length: 7 }, (_, i) => ({ id: 'f' + i, hash: 'h' + i }));
  assert.deepEqual(
    defaultFeedbackSelection(e).map(x => x.id),
    ['f0', 'f1', 'f2', 'f3', 'f4']
  );
});
test('D24·D64: 캡션은 125자에서 접히고 2,200자를 넘으면 초과 표시', () => {
  const long = '가'.repeat(130);
  assert.equal(Array.from(foldCaption(long).head).length, CAPTION_FOLD);
  assert.equal(foldCaption(long).more, true);
  assert.equal(foldCaption('짧다').more, false);
  assert.equal(captionCount('가'.repeat(2300)).over, true);
  assert.equal(captionCount('가'.repeat(2300)).text, '2,300 / 2,200자');
  const html = renderToStaticMarkup(createElement(PostMockup, { caption: long, handle: 'cafe' }));
  assert.match(html, /더 보기/);
  assert.doesNotMatch(html, new RegExp('가{126}'));
});
test('D72: 카드 구성표 복사 글', () => {
  assert.equal(
    outlineText([
      { headline: '제목', body: '본문' },
      { headline: '둘', body: '' },
    ]),
    '1. 제목\n본문\n\n2. 둘'
  );
});
