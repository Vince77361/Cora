import { releaseDenial, productMode } from '@/lib/http/release';
import { NextRequest } from 'next/server';
import { store } from '@/lib/db/store';
import { json, user, sameOrigin, body } from '@/lib/http/http';
import { createScheduledPlan } from '@/features/publishing/server';
import { republish, republishHistory } from '@/features/publishing/server';
import { asOpsError } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  return u
    ? json({
        publications: store().publications(u.id),
        republished: republishHistory(store(), u.id),
        livePublishing: false,
      })
    : json({ error: '로그인이 필요합니다.' }, 401);
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    const denied = releaseDenial('/api/cora/publications', req.method, b);
    if (denied) return json({ error: denied }, 404);
    if (b.action === 'prepare') {
      if (typeof b.reviewId !== 'string' || b.reviewId.length > 80)
        throw new Error('검토 식별자가 필요합니다.');
      return json(
        {
          publication: store().preparePublication(
            u.id,
            b.reviewId,
            b.accountLabel,
            b.scheduledAt ?? ''
          ),
          livePublishing: false,
        },
        201
      );
    }
    if (b.action === 'compose') {
      try {
        const r = createScheduledPlan(store(), u.id, {
          reviewId: b.reviewId,
          accountLabel: b.accountLabel,
          localDateTime: b.localDateTime,
          note: b.note,
          scheduleJob: b.scheduleJob,
        });
        return json({ ...r, livePublishing: false }, r.duplicate ? 200 : 201);
      } catch (e) {
        const o = asOpsError(e);
        return json({ error: o.message }, o.status);
      }
    }
    if (b.action === 'republish') {
      try {
        const r = republish(store(), u.id, {
          fromQueueId: b.fromQueueId,
          localDateTime: b.localDateTime,
          accountLabel: b.accountLabel,
          note: b.note,
          scheduleJob: b.scheduleJob,
        });
        return json({ ...r, livePublishing: false }, r.duplicate ? 200 : 201);
      } catch (e) {
        const o = asOpsError(e);
        return json({ error: o.message }, o.status);
      }
    }
    if (b.action === 'cancel' && typeof b.id === 'string')
      return store().cancelPublication(u.id, b.id)
        ? json({ cancelled: true })
        : json({ error: '준비 작업을 찾을 수 없습니다.' }, 404);
    throw new Error('현재는 준비·취소만 지원하며 실제 전송은 연결 전입니다.');
  } catch (e) {
    const message = (e as Error).message;
    return json(
      { error: message === 'NOT_FOUND' ? '검토 요청을 찾을 수 없습니다.' : message },
      message === 'NOT_FOUND' ? 404 : 400
    );
  }
}
