'use client';
import styles from '@/features/card-editor/components/studio.module.css';
import { RecoveryPanel } from '@/features/card-editor/components/draft-recovery';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';

export function StudioTopBar() {
  const { draft, view, busy, recovery, navigate, recoverDraft } = useStudio();
  return (
    <>
      {!['library', 'settings'].includes(view) && (
        <div className={styles.studioBar}>
          <nav aria-label="콘텐츠 작업실 도구" className={styles.segment}>
            {(
              [
                ['brief', '문안·디자인 편집'],
                ['reviews', '검토·승인'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                className={
                  view === id || (id === 'brief' && view === 'edit') ? styles.navActive : ''
                }
                disabled={busy}
                onClick={() => navigate(id === 'brief' && draft ? 'edit' : id)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      )}
      <details open={!!recovery.problem}>
        <summary>복구함{recovery.drafts.length ? ` · ${recovery.drafts.length}개` : ''}</summary>
        <RecoveryPanel
          recovery={recovery}
          busy={busy}
          onRestore={(id, asNew) => void recoverDraft(id, asNew)}
        />
      </details>
    </>
  );
}
