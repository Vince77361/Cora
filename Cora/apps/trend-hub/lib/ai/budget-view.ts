import type { moneyBudgetRecords, moneyBudgetState } from './money-budget';
import type { usageSettlement } from './usage-settlement';

export type BudgetResponse = {
  scope: 'own-account';
  budget: ReturnType<typeof moneyBudgetState>;
  history: ReturnType<typeof moneyBudgetRecords>;
  settlement?: ReturnType<ReturnType<typeof usageSettlement>['summary']>;
  settlementNote?: string;
  note: string;
};
export const reservationStatus = {
  tracked: '예약액 기록',
  untracked: '예약 기록 없음',
  invalid: '기록 손상',
};
export const budgetBlockers: Record<string, string> = {
  BUDGET_LIMIT: '다음 호출의 예약액이 월 한도를 넘습니다. 새 AI 요청이 차단됩니다.',
  BUDGET_POLICY_INVALID: '서버 예약 설정을 읽을 수 없어 새 AI 요청이 차단됩니다.',
  BUDGET_RECORD_INVALID: '손상된 예약 기록이 있어 새 AI 요청이 차단됩니다.',
  BUDGET_UNTRACKED_CALLS: '예약액이 없는 과거 호출이 있어 새 AI 요청이 차단됩니다.',
};
export function reservationRemaining(b: BudgetResponse['budget']) {
  // A partial ledger is never presented as an available spending allowance.
  return b.enabled && !b.blocked && b.untrackedCalls === 0 && b.invalidRecords === 0
    ? b.remainingReservationWon
    : null;
}
export function appendBudgetPage(
  previous: BudgetResponse | null,
  next: BudgetResponse,
  before?: string
): BudgetResponse {
  if (!before) return next;
  if (
    !previous ||
    previous.history.period !== next.history.period ||
    previous.history.next !== before
  )
    throw new Error('조회 월이나 이전 기록 위치가 바뀌었습니다. 첫 페이지를 다시 확인해 주세요.');
  const ids = new Set(previous.history.records.map(r => r.id));
  if (next.history.records.some(r => ids.has(r.id)))
    throw new Error('중복된 예약 기록을 받았습니다. 첫 페이지를 다시 확인해 주세요.');
  return {
    ...next,
    history: { ...next.history, records: [...previous.history.records, ...next.history.records] },
  };
}
/** Amount lines per layer. Missing layers read "미확인", never 0. */
export function settlementLines(x: NonNullable<BudgetResponse['settlement']>) {
  const money = (l: { currency: string; amount: string }[]) =>
    l.length ? l.map(v => v.amount + ' ' + v.currency).join(' · ') : '미확인';
  const part = (n: number) => (n === x.calls ? '전체' : `${x.calls}건 중 ${n}건`);
  return [
    [
      '공급사 보고 사용량',
      x.calls
        ? `${part(x.usage.providerReported)} 보고 · 미보고 ${x.usage.notReported}건`
        : '호출 없음',
    ],
    [
      '공급사 보고액',
      x.providerReported.calls
        ? `${money(x.providerReported.byCurrency)} (${part(x.providerReported.calls)})`
        : '미확인',
    ],
    [
      '단가표 기반 추정액',
      x.estimated.calls
        ? `${money(x.estimated.byCurrency)} (${part(x.estimated.calls)}, 단가표 ${x.estimated.priceVersions.join(', ')})`
        : '미확인',
    ],
    [
      '원화 환산액',
      x.convertedWon.calls
        ? `${x.convertedWon.amountWon.toLocaleString('ko-KR')}원 (${part(x.convertedWon.calls)}${x.convertedWon.complete ? '' : ', 일부'})`
        : '미확인',
    ],
    [
      '확인된 정산액',
      x.settlementVerified && x.actualCostWon !== null
        ? `${x.actualCostWon.toLocaleString('ko-KR')}원 (전체 호출 청구서 대조)`
        : x.settledWon.calls
          ? `일부 ${x.settledWon.amountWon.toLocaleString('ko-KR')}원 (${part(x.settledWon.calls)}) · 정산 미완료`
          : '미검증',
    ],
  ] as const;
}
