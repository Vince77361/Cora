// 검토함 상태 문구와 필터(D80 승인 무효 표시, D131 받은·보낸 탭과 상태 3단계).
export const reviewLabels: Record<string, string> = {
  pending: '검토 대기',
  approved: '이 버전 승인',
  changes_requested: '수정 요청',
  stale: '새 버전 · 재검토 필요',
  cancelled: '공유 회수',
};
/** D80: 승인 뒤 원본이 바뀌면 '승인 v2 · 현재 v3(승인 무효)'. 그 밖에는 상태 이름. */
export function reviewStatusText(r: {
  status: string;
  effectiveStatus: string;
  version: number;
  current_version?: number;
}) {
  if (r.status === 'approved' && r.effectiveStatus === 'stale')
    return `승인 v${r.version} · 현재 v${r.current_version ?? '?'}(승인 무효)`;
  return reviewLabels[r.effectiveStatus] ?? r.effectiveStatus;
}
/** D131: 상태 필터는 검토 대기·반려·승인 3단계(재검토 필요·회수는 '전체'에서만). */
export const REVIEW_FILTERS = [
  ['all', '전체'],
  ['pending', '검토 대기'],
  ['changes_requested', '반려'],
  ['approved', '승인'],
] as const;
export function filterReviews<
  T extends {
    owner_id: string;
    reviewer_id: string;
    effectiveStatus: string;
    brand?: string | null;
  },
>(items: T[], userId: string, box: 'received' | 'sent', status: string, brand: string) {
  return items.filter(
    r =>
      (box === 'received' ? r.reviewer_id === userId : r.owner_id === userId) &&
      (status === 'all' || r.effectiveStatus === status) &&
      (!brand || r.brand === brand)
  );
}
