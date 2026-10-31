'use client';
import type { Draft, Slide } from '@/features/card-editor';
import styles from '@/features/card-editor/components/studio.module.css';
export function SavedSceneTiming({
  draft,
  selected,
  disabled,
  onPatch,
}: {
  draft: Draft;
  selected: number;
  disabled: boolean;
  onPatch: (v: Partial<Slide>) => void;
}) {
  const slide = draft.slides[selected];
  const missing = draft.slides.flatMap((s, i) =>
    Number.isInteger(s.seconds) &&
    s.seconds! >= 1 &&
    s.seconds! <= 10 &&
    typeof s.subtitle === 'string'
      ? []
      : [i + 1]
  );
  return (
    <section className={styles.panel} aria-label="저장 영상 장면 설정">
      <h3>영상 장면 시간·자막</h3>
      <p>
        선택 장면 {selected + 1} / {draft.slides.length} · 화면의 카드 순서가 영상 순서입니다.
      </p>
      <fieldset disabled={disabled}>
        <label>
          선택한 장면 길이 (초)
          <input
            aria-label="선택한 장면 길이 (초)"
            type="number"
            min={1}
            max={10}
            step={1}
            value={slide.seconds ?? ''}
            placeholder="1~10초를 직접 입력"
            onChange={e =>
              onPatch({ seconds: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
        </label>
        <label>
          선택한 장면 자막
          <textarea
            aria-label="선택한 장면 자막"
            maxLength={200}
            rows={3}
            value={slide.subtitle ?? ''}
            onChange={e => onPatch({ subtitle: e.target.value })}
          />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            style={{ width: 'auto', margin: 0 }}
            type="checkbox"
            aria-label="이 장면은 자막 없이 저장"
            checked={slide.subtitle === ''}
            onChange={e =>
              onPatch(
                e.target.checked ? { subtitle: '', keyword: undefined } : { subtitle: undefined }
              )
            }
          />
          이 장면은 자막 없이 저장
        </label>
        <label>
          영상 자막의 강조 단어
          <input
            aria-label="영상 자막의 강조 단어"
            maxLength={30}
            value={slide.keyword ?? ''}
            onChange={e => onPatch({ keyword: e.target.value })}
          />
        </label>
      </fieldset>
      <p role="status">
        {missing.length
          ? '시간·자막 확인이 필요한 장면: ' + missing.join(', ')
          : '현재 편집 영상 길이: ' + draft.slides.reduce((n, s) => n + s.seconds!, 0) + '초'}
      </p>
      <p className={styles.hint}>
        각 장면의 시간을 직접 입력하고 자막을 쓰거나 자막 없음에 체크해 주세요. 비워 둔 시간을
        임의로 채우지 않습니다. 강조 단어는 그 장면 자막 안에 있어야 합니다. 저장한 뒤 MP4·자막
        버튼으로 파일을 받으세요. 배경음악을 선택해 저장하면 그 음원·음량·끝 페이드를 적용하고,
        없으면 무음입니다. 자막은 선택 가능한 트랙과 SRT입니다.
      </p>
    </section>
  );
}
