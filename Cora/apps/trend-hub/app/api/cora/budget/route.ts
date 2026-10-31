import { store } from '@/lib/db/store';
import { settlementNote, usageSettlement } from '@/lib/ai/usage-settlement';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { z } from 'zod';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const query = z
  .object({
    actorId: z.string().optional(),
    records: z.string().optional(),
    period: z.string().optional(),
    before: z.string().optional(),
  })
  .refine(
    q =>
      q.records === undefined
        ? q.period === undefined && q.before === undefined
        : q.records === '1',
    {
      error: '월(YYYY-MM)과 이전 예약 기록 위치를 확인해 주세요.',
    }
  );
// Own account only. Browser-supplied owner/client IDs never select another ledger.
export const GET = defineRoute({
  auth: 'required',
  input: query,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    const history =
      input.records === '1'
        ? store().moneyBudgetRecords(user.id, { period: input.period, before: input.before })
        : null;
    // Settlement layers for the same month as history; each layer stays separate from the KRW reservation.
    return {
      budget: store().moneyBudget(user.id),
      scope: 'own-account',
      ...(history
        ? {
            history,
            settlement: usageSettlement(store()).summary(user.id, history.period),
            settlementNote,
          }
        : {}),
      note: '서버 설정 원화 예약액입니다. 공급사 청구액·환율·실사용 정산이나 실제 과금 상한을 검증한 값이 아닙니다. 실패·중단·비용 미확인도 예약을 유지합니다. history는 선택한 월의 예약 기록이며 budget은 현재 월 설정입니다. 예약 누락·손상은 무료나 예약 해제를 뜻하지 않습니다.',
    };
  },
});
