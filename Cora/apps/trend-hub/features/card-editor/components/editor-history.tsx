'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api/client';
import { useSession } from '@/hooks/use-session';
import { useRevisions, type Revision } from '../hooks/use-revisions';
import type { Draft } from '@/features/card-editor/utils/model';
import { toErrorMessage } from '@/lib/http/errors';

const restoreLabel = (r: Revision) => `v${r.version}${r.kind ? `(${r.kind})` : ''}로 되돌리기`;

/** Saved versions of one project. Restoring returns an unsaved draft through onRestore; saving it creates a new version. */
export function HistoryPanel({
  projectId,
  currentVersion,
  onRestore,
}: {
  projectId: string;
  currentVersion: number;
  onRestore: (draft: Draft, version: number) => void;
}) {
  const userId = useSession().data?.user?.id,
    revisions = useRevisions(userId, projectId, currentVersion),
    items: Revision[] = revisions.data ?? [];
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(0);
  const loaded = !revisions.isPending;
  useEffect(() => {
    if (revisions.error) setError(toErrorMessage(revisions.error, '이력을 불러오지 못했습니다.'));
    else if (revisions.isSuccess) setError('');
  }, [revisions.error, revisions.isSuccess]);
  async function restore(version: number) {
    if (
      !window.confirm(
        `v${version}로 되돌릴까요? 저장하면 v${version}과 같은 카드가 새 판으로 저장됩니다. 저장하기 전까지 현재 저장본은 바뀌지 않습니다.`
      )
    )
      return;
    setBusy(version);
    setError('');
    try {
      const b = await apiFetch<{ draft: Draft }>('/api/cora/revisions', {
        json: { action: 'restore', projectId, version, currentVersion },
      });
      onRestore(b.draft as Draft, version);
    } catch (e) {
      setError(e instanceof Error ? e.message : '복원하지 못했습니다.');
    } finally {
      setBusy(0);
    }
  }
  return (
    <section
      aria-label="저장 이력"
      style={{
        display: 'grid',
        gap: 8,
        padding: 12,
        border: '1px solid hsl(var(--border-strong))',
        borderRadius: 12,
        background: 'hsl(var(--card))',
      }}
    >
      <h3 style={{ margin: 0, fontSize: 16 }}>저장 이력</h3>
      {error && (
        <p role="alert" style={{ margin: 0, color: 'hsl(var(--destructive))' }}>
          {error}
        </p>
      )}
      {loaded && !items.length && !error && (
        <p style={{ margin: 0 }}>저장한 버전이 아직 없습니다.</p>
      )}
      <ol
        aria-label="저장 버전 목록"
        style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}
      >
        {items.map(r => (
          <li
            key={r.version}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}
          >
            <strong>
              v{r.version}
              {r.kind ? ` · ${r.kind}` : ''}
            </strong>
            <span>{new Date(r.created).toLocaleString('ko-KR')}</span>
            <span>카드 {r.slideCount}장</span>
            <span style={{ color: 'hsl(var(--muted-foreground))', flex: 1 }}>
              {r.captionPreview}
            </span>
            {r.current ? (
              <span>현재 버전</span>
            ) : (
              <button
                type="button"
                aria-label={restoreLabel(r)}
                disabled={busy > 0}
                onClick={() => restore(r.version)}
              >
                {restoreLabel(r)}
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
