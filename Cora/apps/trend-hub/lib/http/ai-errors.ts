import { limitNoticeFor } from '@/lib/ai/limit-notice';
import { moneyBudgetFailure } from '@/lib/ai/money-budget';
import { ApiError, codeForStatus, legacyErrors } from '@/lib/http/errors';

/** legacyErrors에 더해, AI 비용 예산 때문에 막힌 경우를 예산 안내 문구·상태로 돌려준다. */
export function aiErrors(
  table: Record<string, { status: number; message: string }> = {},
  unknownMessage?: string
) {
  const base = legacyErrors(table, unknownMessage);
  return (e: unknown): ApiError | null => {
    const budget = moneyBudgetFailure(e);
    if (budget) return new ApiError(codeForStatus(budget.status), budget.error, budget.status);
    // 대기 한도·호출 한도는 사유와 다음 행동 링크(next)를 함께 보낸다.
    const notice = e instanceof Error ? limitNoticeFor(e.message) : null;
    if (notice)
      return new ApiError('CONFLICT', notice.error, 409, undefined, { next: notice.next });
    return base(e);
  };
}
