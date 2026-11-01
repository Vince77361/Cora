'use client';
import type { Draft } from '@/features/card-editor/utils/model';
import {
  templateLayoutChanges,
  type TemplateLayout,
} from '@/features/card-editor/utils/template-layout';
const labels: Record<string, string> = {
  ratio: '비율',
  template: '디자인',
  font: '서체',
  textScale: '글자 크기',
  align: '정렬',
  letterSpacing: '자간',
  lineHeight: '줄 간격',
  imageFit: '사진 맞춤',
  imagePosition: '사진 위치',
  imageBrightness: '사진 밝기',
};
function location(path: string) {
  const m = /^slides\[(\d+)\]\.style\.(.+)$/.exec(path);
  return m
    ? Number(m[1]) + 1 + '번 카드 · ' + labels[m[2]]
    : '전체 카드 · ' + labels[path.split('.')[1]];
}
export function TemplateLayoutPanel({
  draft,
  disabled,
  onMode,
  onRelease,
}: {
  draft: Draft;
  disabled: boolean;
  onMode: (mode: TemplateLayout['mode']) => void;
  onRelease: () => void;
}) {
  const ref = draft.templateLayout;
  if (!ref) return null;
  const changes = templateLayoutChanges(draft, ref);
  return (
    <section className="studio-panel" aria-label="저장 템플릿 기준">
      <h3>저장 템플릿 기준 · v{ref.version}</h3>
      <p>
        {ref.mode === 'strict'
          ? '고정 모드 · 아래 디자인·카드 설정을 유지합니다.'
          : '유연 모드 · 당시 설정과 달라진 항목을 표시합니다.'}
      </p>
      <p className="studio-hint">
        당시 저장한 디자인과 카드별 문자·사진 설정이 기준입니다. 문안·강조 단어·추가 요소·카드 수는
        이 규칙 밖입니다. 현재 템플릿으로 자동 교체하지 않습니다.
      </p>
      <div className="studio-actions">
        <button
          className="studio-secondary"
          style={{ minHeight: 44 }}
          disabled={disabled || ref.mode === 'flexible'}
          onClick={() => onMode('flexible')}
        >
          유연 모드로 변경
        </button>
        <button
          className="studio-secondary"
          style={{ minHeight: 44 }}
          disabled={disabled || ref.mode === 'strict'}
          onClick={() => onMode('strict')}
        >
          기준 설정으로 돌리고 고정
        </button>
        <button
          className="studio-secondary"
          style={{ minHeight: 44 }}
          disabled={disabled}
          onClick={onRelease}
        >
          템플릿 기준 해제
        </button>
      </div>
      {changes.length ? (
        <>
          <h3 className="studio-subhead">당시 기준과 달라진 설정 {changes.length}개</h3>
          <ul>
            {changes.map(c => (
              <li key={c.path}>
                {location(c.path)}: {c.before ?? '저장 설정 없음'} → {c.after ?? '설정 없음'}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>당시 기준과 달라진 설정이 없습니다.</p>
      )}
      <p className="studio-hint">
        모드 변경·기준 복귀·해제는 편집 내용입니다. 직접 작업 저장을 눌러 보관하세요.
      </p>
    </section>
  );
}
