import type { CoraStore } from '@/lib/db/store';
import type { PreparationStore } from '@/lib/cora/preparation';
import { preparationModules } from '@/lib/cora/preparation-service';
/** Call inside the existing scoped client transaction. Does not expire/retry runs. */
export function operationSnapshot(
  s: CoraStore,
  p: PreparationStore,
  owner: string,
  client: string,
  now: number
) {
  const profile = p.profile(owner, client),
    backlog = p.backlog(owner, client),
    serverEnabled = process.env.CORA_SCHEDULER === '1' && process.env.CORA_SCHEDULER_AI === '1';
  return {
    observedAt: new Date(now).toISOString(),
    periodStart: new Date(now - 86400000).toISOString(),
    clientCalls: p.callWindow(owner, client, now),
    accountCalls: s.generationWindow(owner, now),
    states: p.operationCounts(owner, client, now),
    running: p.activeCount(owner, client),
    inventory: {
      used: backlog,
      limit: profile.settings.maxBacklog,
      batchSize: profile.settings.count,
      availableForBatch: backlog + profile.settings.count <= profile.settings.maxBacklog,
    },
    automatic: {
      configured: profile.settings.enabled,
      serverEnabled,
      nextAt: profile.nextAt || null,
    },
    notice:
      '최근24시간 예약 집계입니다. 실패·응답 불명 예약도 포함하며 실제 청구 금액이 아닙니다. 다음 슬롯 시각은 새 예약이 없을 때의 예상입니다. 시간 도달만으로 자동 호출하거나 게시하지 않습니다.',
  };
}
export function operationsStatus(s: CoraStore, actor: string, client: string, now = Date.now()) {
  const { p } = preparationModules(s);
  return s.withClientAccess(actor, client, owner => operationSnapshot(s, p, owner, client, now));
}
export type OperationsStatus = ReturnType<typeof operationsStatus>;
