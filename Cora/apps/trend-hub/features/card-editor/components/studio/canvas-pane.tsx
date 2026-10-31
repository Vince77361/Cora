'use client';
import { cardHeight } from '@/features/card-editor/utils/model';
import { CardCanvas } from '@/features/card-editor/components/card-editor-a';
import styles from '@/features/card-editor/components/studio.module.css';
import { GatedButton, firstGate } from '@/components/ui/gated-button';
import { useStudio, useStudioDraft } from '@/features/card-editor/components/studio/studio-context';

export function CanvasPane() {
  const {
    selected,
    setDraft,
    setSelected,
    setSideTab,
    busy,
    templateStrict,
    preview,
    layoutSlots,
    patchSlide,
    move,
  } = useStudio();
  const draft = useStudioDraft();
  return (
    <section className={styles.canvas}>
      <div className={styles.canvasBar}>
        <span>
          1080 × {cardHeight(draft.design?.ratio)} · {draft.design?.ratio ?? '4:5'}
        </span>
        <span>
          {selected + 1} / {draft.slides.length}
        </span>
      </div>
      {preview && (
        <div className={styles.artwork}>
          <CardCanvas
            preview={preview}
            slide={draft.slides[selected]}
            disabled={busy || templateStrict}
            onEditText={() => setSideTab('text')}
            onLayers={sl => patchSlide({ layers: sl.layers })}
          />
        </div>
      )}
      {preview?.overflow && (
        <p role="alert" className={styles.error}>
          글이 카드 밖으로 넘칩니다. 문구를 줄이거나 사진을 빼 주세요.
        </p>
      )}
      <div className={styles.moveBar}>
        <button disabled={selected === 0} onClick={() => move(-1)} aria-label="카드 앞으로 이동">
          ← 앞으로
        </button>
        <button
          disabled={selected === draft.slides.length - 1}
          onClick={() => move(1)}
          aria-label="카드 뒤로 이동"
        >
          뒤로 →
        </button>
        <GatedButton
          busy={false}
          gate={firstGate([[draft.slides.length <= 2, { reason: '카드는 2장 이상이어야 해요.' }]])}
          onClick={() => {
            if (!window.confirm('이 카드를 삭제할까요?')) return;
            setDraft(
              layoutSlots({
                ...draft,
                slides: draft.slides.filter((_, i) => i !== selected),
              })
            );
            setSelected(Math.max(0, selected - 1));
          }}
        >
          카드 삭제
        </GatedButton>
      </div>
    </section>
  );
}
