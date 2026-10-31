// 편집 화면 사이드바(10/31): 캔버스 아래에 길게 쌓이던 패널을 오른쪽 탭으로 묶는다. 순서는 작업 순서.
export type EditorSideTab = 'text' | 'design' | 'video' | 'publish' | 'review';

export const EDITOR_SIDE_TABS: readonly { id: EditorSideTab; label: string }[] = [
  { id: 'text', label: '문구·사진' },
  { id: 'design', label: '디자인' },
  { id: 'video', label: '영상' },
  { id: 'publish', label: '게시' },
  { id: 'review', label: '검토' },
];

export function editorSideTab(value: string): EditorSideTab {
  return EDITOR_SIDE_TABS.find(t => t.id === value)?.id ?? 'text';
}
