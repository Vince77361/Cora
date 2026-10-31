// D146 숏츠 첫 5초 제목 상자: 자막 원문 한 문장과 글자 단위로 같고, 끄면 넣지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  titleBoxText,
  subtitleSentences,
  TITLE_BOX_SECONDS,
} from '@/features/video/utils/title-box';
import { validateShortOptions } from '@/features/video/services/shorts';

const subs = [
  { text: '오늘은 목요일 모임 이야기예요. 저녁 7시에 시작해요!' },
  { text: '예약은 페이지에서 받아요.' },
];
test('자막을 문장으로 나누고 강조어가 든 문장을 고른다', () => {
  assert.deepEqual(subtitleSentences(subs), [
    '오늘은 목요일 모임 이야기예요.',
    '저녁 7시에 시작해요!',
    '예약은 페이지에서 받아요.',
  ]);
  assert.equal(titleBoxText(subs, undefined, '예약'), '예약은 페이지에서 받아요.');
  assert.equal(titleBoxText(subs), '오늘은 목요일 모임 이야기예요.');
  assert.equal(TITLE_BOX_SECONDS, 5);
});
test('직접 고친 문구는 자막 원문 한 문장과 글자까지 같아야 통과', () => {
  assert.equal(titleBoxText(subs, '저녁 7시에 시작해요!'), '저녁 7시에 시작해요!');
  assert.throws(() => titleBoxText(subs, '저녁 8시에 시작해요!'), /글자까지 같아야/);
});
test('제목 상자는 기본 켜짐, titleBox:false면 꺼진다', () => {
  assert.equal(validateShortOptions({}).titleBox, true);
  assert.equal(validateShortOptions({ titleBox: false }).titleBox, false);
});
