'use client';
import { artwork } from '@/features/card-editor/services/artwork';
import styles from '@/features/card-editor/components/studio.module.css';
import { GatedButton, firstGate } from '@/components/ui/gated-button';
import { useStudio, useStudioDraft } from '@/features/card-editor/components/studio/studio-context';

export function FilmstripPane() {
  const { selected, setDraft, setSelected, layoutSlots } = useStudio();
  const draft = useStudioDraft();
  return (
    <aside className={styles.filmstrip}>
      <span className={styles.navLabel}>카드 {draft.slides.length}장</span>
      {draft.slides.map((s, i) => (
        <button
          className={i === selected ? styles.thumbActive : styles.thumb}
          key={s.id}
          onClick={() => setSelected(i)}
          aria-label={`${i + 1}번 카드 선택`}
          aria-pressed={i === selected}
        >
          <img src={artwork(s, draft, i).url} alt={`${i + 1}번 카드 미리보기`} />
          <span>
            {String(i + 1).padStart(2, '0')}{' '}
            {i === 0 ? '표지' : i === draft.slides.length - 1 ? '마무리' : '본문'}
          </span>
        </button>
      ))}
      <GatedButton
        className={styles.addCard}
        busy={false}
        gate={firstGate([[draft.slides.length >= 12, { reason: '카드는 12장까지예요.' }]])}
        onClick={() => {
          const slides = [
            ...draft.slides,
            { id: crypto.randomUUID(), headline: '새 카드', body: '' },
          ];
          setDraft(layoutSlots({ ...draft, slides }));
          setSelected(slides.length - 1);
        }}
      >
        ＋ 카드 추가
      </GatedButton>
    </aside>
  );
}
