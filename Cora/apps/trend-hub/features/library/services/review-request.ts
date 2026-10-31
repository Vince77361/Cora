import type { Project } from '@/features/card-editor';
import { toErrorMessage } from '@/lib/http/errors';
export type Review = {
  client_id?: string | null;
  brand?: string;
  title?: string;
  id: string;
  project_id: string;
  owner_id: string;
  reviewer_id: string;
  version: number;
  current_version: number;
  status: string;
  effectiveStatus: string;
  comment: string;
  owner_email: string;
  reviewer_email: string;
  snapshot?: Project;
};
export type ReviewScope = { actorId: string; clientId: string };
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
/** Expected actor is also checked by the server before a scoped mutation. No automatic retries. */
export async function reviewRequest(
  scope: ReviewScope,
  o: Options,
  data?: Record<string, unknown>,
  id?: string
): Promise<{ reviews?: Review[]; review?: Review; cancelled?: boolean } | null> {
  const current = () => o.current() && !o.signal.aborted,
    fetcher = o.fetcher ?? fetch;
  if (!current()) return null;
  async function session() {
    const r = await fetcher('/api/cora/session', { cache: 'no-store', signal: o.signal });
    if (!current()) return false;
    const v = await r.json();
    if (!current()) return false;
    if (!r.ok || v.user?.id !== scope.actorId)
      throw new Error('로그인 사용자가 바뀌었습니다. 검토를 닫고 다시 로그인해 주세요.');
    return true;
  }
  if (!(await session()) || !current()) return null;
  const query = new URLSearchParams({
    actorId: scope.actorId,
    ...(scope.clientId ? { clientId: scope.clientId } : {}),
    ...(id ? { id } : {}),
  });
  const r = await fetcher('/api/cora/reviews?' + query, {
    method: data ? 'POST' : 'GET',
    cache: 'no-store',
    signal: o.signal,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data
      ? JSON.stringify({
          ...data,
          actorId: scope.actorId,
          ...(scope.clientId ? { clientId: scope.clientId } : {}),
        })
      : undefined,
  });
  if (!current()) return null;
  const v = await r.json();
  if (!current()) return null;
  if (!r.ok)
    throw new Error(
      toErrorMessage(
        v,
        '검토 결과를 확인하지 못했습니다. 자동으로 다시 요청하지 않습니다. 목록을 명시적으로 새로고침해 주세요.'
      )
    );
  const check = (review: Review) => {
    if (
      !review ||
      ![review.owner_id, review.reviewer_id].includes(scope.actorId) ||
      (scope.clientId &&
        ((review.snapshot?.clientId ?? review.client_id) !== scope.clientId ||
          (review.client_id != null && review.client_id !== scope.clientId))) ||
      (review.snapshot &&
        (review.snapshot.id !== review.project_id ||
          review.snapshot.version !== review.version ||
          (scope.clientId && review.snapshot.clientId !== scope.clientId)))
    )
      throw new Error('검토 버전이나 브랜드 범위가 다릅니다. 목록을 새로 불러와 주세요.');
  };
  if (Array.isArray(v.reviews)) v.reviews.forEach(check);
  else if (v.review) check(v.review);
  else if (v.cancelled !== true) throw new Error('검토 응답을 확인하지 못했습니다.');
  if (!(await session()) || !current()) return null;
  return v;
}
