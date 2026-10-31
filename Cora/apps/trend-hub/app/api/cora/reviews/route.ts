import { NextRequest } from 'next/server';
import { store } from '@/lib/db/store';
import { json, user, sameOrigin, body } from '@/lib/http/http';
import { notifyUser } from '@/features/auth/server';
import { autopostAfterApproval } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const q = req.nextUrl.searchParams;
  if (q.has('actorId') && q.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  const client = q.get('clientId'),
    id = q.get('id');
  if (!id)
    return json({
      reviews: store()
        .reviews(u.id)
        .filter(r => !client || r.client_id === client),
    });
  const review = store().review(u.id, id);
  return review && (!client || review.snapshot.clientId === client)
    ? json({ review })
    : json({ error: '검토 요청을 찾을 수 없습니다.' }, 404);
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    if (b.actorId !== undefined && b.actorId !== u.id)
      return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
    if (
      b.clientId !== undefined &&
      (typeof b.clientId !== 'string' || !b.clientId || b.clientId.length > 80)
    )
      throw new Error('브랜드를 확인해 주세요.');
    const id = (v: unknown) => {
      if (typeof v !== 'string' || v.length > 80 || !v) throw new Error('식별자를 확인해 주세요.');
      return v;
    };
    if (b.action === 'request') {
      if (typeof b.email !== 'string' || b.email.length > 254 || !Number.isInteger(b.version))
        throw new Error('검토자 이메일과 저장 버전이 필요합니다.');
      const review = store().requestReview(u.id, id(b.projectId), b.version, b.email);
      notifyUser(review?.reviewer_id, 'review_requested', {
        title: `${u.email}님이 검토를 요청했습니다`,
        body: `${review?.snapshot.brief.brand ?? ''} · v${review?.version}`,
        link: '/studio',
      });
      return json({ review }, 201);
    }
    if (b.action === 'decide') {
      const review = store().decideReview(u.id, id(b.id), b.status, b.comment, b.clientId);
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
          const r = autopostAfterApproval(store(), review.owner_id, review.id);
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
      return json({ review, autopost });
    }
    if (b.action === 'cancel')
      return store().cancelReview(u.id, id(b.id), b.clientId)
        ? json({ cancelled: true })
        : json({ error: '검토 요청을 찾을 수 없습니다.' }, 404);
    throw new Error('지원하지 않는 작업입니다.');
  } catch (e) {
    const msg = e instanceof Error ? e.message : '검토 처리 실패';
    return json(
      {
        error:
          msg === 'NOT_FOUND'
            ? '검토 요청 또는 작업을 찾을 수 없습니다.'
            : msg === 'CONFLICT'
              ? '저장 버전이나 검토 상태가 변경됐습니다. 새로 불러와 주세요.'
              : msg,
      },
      msg === 'NOT_FOUND' ? 404 : msg === 'CONFLICT' ? 409 : 400
    );
  }
}
