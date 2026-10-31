'use client';
import { CoraIcon } from '@/components/ui/cora-icon';
import styles from '@/features/card-editor/components/studio.module.css';
import { apiFetch } from '@/lib/api/client';
import { type ProjectSummary } from '@/features/card-editor/hooks/use-projects';

export type Summary = ProjectSummary;
export type View =
  | 'clients'
  | 'brief'
  | 'ideas'
  | 'edit'
  | 'library'
  | 'connections'
  | 'reviews'
  | 'publications'
  | 'assets'
  | 'settings'
  | 'import'
  | 'shorts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const api = (url: string, method = 'GET', data?: unknown): Promise<any> =>
  apiFetch(`/api/cora${url}`, { method, ...(data ? { json: data } : {}) });
export const statusLabel = { draft: '작성 중', review: '검토 필요', ready: '내 검토 완료' };
export function Mark() {
  return (
    <span className={styles.mark} aria-hidden="true">
      <CoraIcon size={30} />
    </span>
  );
}
export function Arrow() {
  return <span aria-hidden="true">↗</span>;
}
