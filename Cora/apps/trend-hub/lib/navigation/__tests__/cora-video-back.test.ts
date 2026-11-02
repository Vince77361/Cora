// 11/2: 영상 편집기 '‹ 내 영상'이 메뉴(결과)와 다른 옛 목록 표로 갔다. 결과 화면의 영상 탭으로 돌아간다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoListHref } from '../navigation-model';
import { libraryKindFrom } from '@/features/card-editor/utils/library-items';

test('영상 편집기에서 돌아가면 결과 화면의 영상 탭(브랜드는 그대로)', () => {
  assert.equal(videoListHref(), '/library?kind=video');
  assert.equal(videoListHref('c1'), '/library?kind=video&clientId=c1');
  assert.equal(videoListHref(''), '/library?kind=video');
});

test('결과 화면은 주소의 kind로 처음 탭을 고른다(모르는 값은 전체)', () => {
  assert.equal(libraryKindFrom('?kind=video'), 'video');
  assert.equal(libraryKindFrom('?kind=card&clientId=x'), 'card');
  assert.equal(libraryKindFrom('?kind=other'), 'all');
  assert.equal(libraryKindFrom(''), 'all');
});
