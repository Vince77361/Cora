// 편집 화면 사이드바(10/31): 캔버스 아래에 길게 쌓이던 패널을 오른쪽 탭 다섯 개로 묶는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR_SIDE_TABS, editorSideTab } from '@/features/card-editor/utils/editor-sidebar';

test('탭은 작업 순서대로 문구·사진 → 디자인 → 영상 → 게시 → 검토', () => {
  assert.deepEqual(
    EDITOR_SIDE_TABS.map(t => t.label),
    ['문구·사진', '디자인', '영상', '게시', '검토']
  );
  assert.equal(new Set(EDITOR_SIDE_TABS.map(t => t.id)).size, EDITOR_SIDE_TABS.length);
});

test('모르는 값은 첫 탭(문구·사진)으로', () => {
  assert.equal(editorSideTab('design'), 'design');
  assert.equal(editorSideTab('nope'), 'text');
  assert.equal(editorSideTab(''), 'text');
});
