import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { releaseDenial } from '@/lib/http/release';
import { createScheduledPlan } from '../utils/ops-composer';
import { asOpsError } from '../utils/ops-errors';
import { republish, republishHistory } from '../utils/ops-republish';
import { localSimulation } from './queue';

export const publicationsRead = (s: CoraStore, userId: string) => ({
  publications: s.publications(userId),
  republished: republishHistory(s, userId),
  livePublishing: false,
});

const opsFail = (e: unknown): never => {
  const o = asOpsError(e);
  throw new ApiError(
    o.status === 404 ? 'NOT_FOUND' : o.status === 409 ? 'CONFLICT' : 'BAD_REQUEST',
    o.message,
    o.status
  );
};

/** 준비·만들기·다시 올리기·취소. 새로 만든 것만 created로 알린다. */
export function publicationsAct(
  s: CoraStore,
  userId: string,
  method: string,
  b: Record<string, unknown>
): { data: unknown; created?: boolean } {
  const denied = releaseDenial('/api/cora/publications', method, b);
  if (denied) throw new ApiError('NOT_FOUND', denied, 404);
  if (b.action === 'prepare') {
    if (typeof b.reviewId !== 'string' || b.reviewId.length > 80)
      throw new Error('검토 식별자가 필요합니다.');
    return {
      data: {
        publication: s.preparePublication(
          userId,
          b.reviewId,
          b.accountLabel as never,
          (b.scheduledAt as never) ?? ''
        ),
        livePublishing: false,
      },
      created: true,
    };
  }
  if (b.action === 'compose') {
    try {
      const r = createScheduledPlan(s, userId, {
        reviewId: b.reviewId,
        accountLabel: b.accountLabel,
        localDateTime: b.localDateTime,
        note: b.note,
        scheduleJob: b.scheduleJob,
      } as never);
      return { data: { ...r, livePublishing: false }, created: !r.duplicate };
    } catch (e) {
      return opsFail(e);
    }
  }
  if (b.action === 'republish') {
    try {
      const r = republish(s, userId, {
        fromQueueId: b.fromQueueId,
        localDateTime: b.localDateTime,
        accountLabel: b.accountLabel,
        note: b.note,
        scheduleJob: b.scheduleJob,
      } as never);
      return { data: { ...r, livePublishing: false }, created: !r.duplicate };
    } catch (e) {
      return opsFail(e);
    }
  }
  if (b.action === 'cancel' && typeof b.id === 'string') {
    if (!s.cancelPublication(userId, b.id))
      throw new ApiError('NOT_FOUND', '준비 작업을 찾을 수 없습니다.', 404);
    return { data: { cancelled: true } };
  }
  throw new Error('현재는 준비·취소만 지원하며 실제 전송은 연결 전입니다.');
}

export function simulationRead(s: CoraStore, userId: string, id?: string) {
  try {
    return id
      ? { events: s.publicationQueue.history(userId, id), mode: 'simulation' }
      : { jobs: s.publicationQueue.list(userId), mode: 'simulation' };
  } catch {
    throw new ApiError('NOT_FOUND', '모의 작업을 찾을 수 없습니다.', 404);
  }
}

export async function simulationAct(
  s: CoraStore,
  userId: string,
  b: { id: string; action: string }
): Promise<{ data: unknown; created?: boolean }> {
  const q = s.publicationQueue;
  if (b.action === 'enqueue')
    return { data: { id: q.enqueue(userId, b.id), mode: 'simulation' }, created: true };
  if (b.action === 'tick') {
    await q.tick(userId, b.id, localSimulation);
    return { data: { jobs: q.list(userId), mode: 'simulation' } };
  }
  if (b.action === 'cancel')
    return { data: { cancelled: q.cancel(userId, b.id), mode: 'simulation' } };
  throw new Error('지원하지 않는 모의 작업입니다.');
}
