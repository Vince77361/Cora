import type { CoraStore } from '@/lib/db/store';
import { runOnce, schedulerEnabled } from './scheduler-runner';
import type { JobKind } from './scheduler';

export function schedulerRead(s: CoraStore, userId: string, id?: string) {
  const sch = s.scheduler;
  return id
    ? { runs: sch.runs(userId, id) }
    : {
        jobs: sch.list(userId),
        background: schedulerEnabled(),
        aiAutomation: process.env.CORA_SCHEDULER_AI === '1',
      };
}

/** 예약 만들기·멈춤·다시 시작·취소·AI 허용·지금 실행. 새로 만든 예약만 created로 알린다. */
export async function schedulerAct(
  s: CoraStore,
  userId: string,
  b: Record<string, unknown>
): Promise<{ data: unknown; created?: boolean }> {
  const sch = s.scheduler;
  const id = typeof b.id === 'string' ? b.id.slice(0, 80) : '';
  if (b.action === 'schedule') {
    const kind = b.kind as JobKind;
    let runAt: number | undefined;
    if (b.runAt != null) {
      runAt = Date.parse(String(b.runAt));
      if (!Number.isFinite(runAt)) throw new Error('실행 시각을 확인해 주세요.');
    }
    if (kind === 'publication_tick' && runAt == null) {
      const job = s.publicationQueue.get(userId, String(b.refId ?? ''));
      const draft = job?.draft_id ? s.publications(userId, job.draft_id)[0] : null;
      const at = draft?.scheduledAt ? Date.parse(draft.scheduledAt) : NaN;
      if (Number.isFinite(at) && at > Date.now()) runAt = at;
    }
    const payload =
      kind === 'recipe_run'
        ? {
            format: ['blog', 'script', 'ideas'].includes(b.format as string) ? b.format : 'blog',
            material: typeof b.material === 'string' ? b.material.slice(0, 20000) : '',
          }
        : {};
    const r = sch.schedule(userId, {
      kind,
      refId: String(b.refId ?? ''),
      runAt,
      intervalMs:
        b.intervalMs == null ? (kind === 'publication_tick' ? 10000 : null) : Number(b.intervalMs),
      aiAllowed: b.aiAllowed === true,
      payload,
    } as never);
    return { data: { ...r, jobs: sch.list(userId) }, created: r.created };
  }
  if (b.action === 'pause')
    return { data: { changed: sch.pause(userId, id), jobs: sch.list(userId) } };
  if (b.action === 'resume')
    return { data: { changed: sch.resume(userId, id), jobs: sch.list(userId) } };
  if (b.action === 'cancel')
    return { data: { changed: sch.cancel(userId, id), jobs: sch.list(userId) } };
  if (b.action === 'ai')
    return {
      data: { changed: sch.setAiAllowed(userId, id, b.allowed === true), jobs: sch.list(userId) },
    };
  if (b.action === 'run-now') {
    const results = await runOnce(userId);
    return { data: { results, jobs: sch.list(userId) } };
  }
  throw new Error('지원하지 않는 예약 작업입니다.');
}
