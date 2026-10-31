import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { notifyUser } from '@/features/auth/server';
import { autopostAfterApproval } from '@/features/publishing/server';

type Actor = { id: string; email: string };
const notFound = () => new ApiError('NOT_FOUND', '검토 요청을 찾을 수 없습니다.', 404);

export function reviewsRead(
  s: CoraStore,
  u: Actor,
  q: { clientId?: string; id?: string }
): { reviews: unknown[] } | { review: unknown } {
  if (!q.id)
    return { reviews: s.reviews(u.id).filter(r => !q.clientId || r.client_id === q.clientId) };
  const review = s.review(u.id, q.id);
  if (!review || (q.clientId && review.snapshot.clientId !== q.clientId)) throw notFound();
  return { review };
}

const idOf = (v: unknown) => {
  if (typeof v !== 'string' || v.length > 80 || !v) throw new Error('식별자를 확인해 주세요.');
  return v;
};

/** 검토 요청·결정·취소. 요청만 새로 만들어지므로 created로 알린다. */
export function reviewsAct(
  s: CoraStore,
  u: Actor,
  b: Record<string, unknown>
): { data: unknown; created?: boolean } {
  if (
    b.clientId !== undefined &&
    (typeof b.clientId !== 'string' || !b.clientId || b.clientId.length > 80)
  )
    throw new Error('브랜드를 확인해 주세요.');
  if (b.action === 'request') {
    if (typeof b.email !== 'string' || b.email.length > 254 || !Number.isInteger(b.version))
      throw new Error('검토자 이메일과 저장 버전이 필요합니다.');
    const review = s.requestReview(u.id, idOf(b.projectId), b.version as number, b.email);
    notifyUser(review?.reviewer_id, 'review_requested', {
      title: `${u.email}님이 검토를 요청했습니다`,
      body: `${review?.snapshot.brief.brand ?? ''} · v${review?.version}`,
      link: '/studio',
    });
    return { data: { review }, created: true };
  }
  if (b.action === 'decide') {
    const review = s.decideReview(
      u.id,
      idOf(b.id),
      b.status as never,
      b.comment as never,
      b.clientId as never
    );
    notifyUser(review?.owner_id, 'review_decided', {
      title:
        review?.status === 'approved'
          ? `${u.email}님이 승인했습니다`
          : `${u.email}님이 수정을 요청했습니다`,
      body: review?.comment ?? '',
      link: '/studio',
    });
    // 승인되면 자동 게시 설정에 따라 예약한다. 실패해도 승인은 그대로이고 알림만 보낸다.
    let autopost = null;
    if (review?.status === 'approved' && review.owner_id) {
      try {
        const r = autopostAfterApproval(s, review.owner_id, review.id);
        if (r.scheduled) {
          autopost = r;
          notifyUser(review.owner_id, 'publish_result', {
            title: `${r.live ? '자동 게시' : '시험 모드 자동 게시'} 예약: ${r.local.replace('T', ' ')}`,
            body: `${r.accountLabel}${r.live ? '' : ' · ' + r.reasons[0]}`,
            link: '/results/autopost',
          });
        }
      } catch (e) {
        notifyUser(review.owner_id, 'schedule_failed', {
          title: '자동 게시 예약을 만들지 못했어요',
          body: e instanceof Error ? e.message : '',
          link: '/results/autopost',
        });
      }
    }
    return { data: { review, autopost } };
  }
  if (b.action === 'cancel') {
    if (!s.cancelReview(u.id, idOf(b.id), b.clientId as never)) throw notFound();
    return { data: { cancelled: true } };
  }
  throw new Error('지원하지 않는 작업입니다.');
}
