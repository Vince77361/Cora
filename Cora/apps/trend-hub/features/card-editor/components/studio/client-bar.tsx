'use client';
import styles from '@/features/card-editor/components/studio.module.css';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';

export function ClientBar() {
  const { clients, draft, project, sharedFrom, busy, activeClientId, assignClient } = useStudio();
  return (
    <section className={[styles.panel, styles.clientBar].join(' ')}>
      <label>
        작업 브랜드
        <select
          aria-label="작업 브랜드"
          disabled={busy || !!sharedFrom}
          value={activeClientId}
          onChange={e => assignClient(e.target.value)}
        >
          <option value="">브랜드 미지정 · 기존 작업</option>
          {clients
            .filter(c => !project || !!sharedFrom || c.access === 'owner')
            .map(c => (
              <option key={c.id} value={c.id}>
                {c.access === 'editor' ? '팀 · ' : ''}
                {c.name}
              </option>
            ))}
        </select>
      </label>
      {draft && (
        <p className={styles.hint}>
          브랜드 지정 변경은 저장한 뒤 반영됩니다. 내용은 그대로 유지하며 다시 검토해 주세요.
        </p>
      )}
      {draft?.adBriefReference && (
        <p className={styles.hint}>
          광고안 {draft.adBriefReference.conceptIndex + 1} · 확정 방향 v
          {draft.adBriefReference.briefVersion}에서 가져온 초안입니다. 이후 편집 내용은 직접 검토해
          주세요.
        </p>
      )}
    </section>
  );
}
