import { NextRequest } from 'next/server';
import { json, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { settlementNote, usageSettlement } from '@/lib/cora/usage-settlement';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Own account only. Browser-supplied owner/client IDs never select another ledger.
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const actor = req.nextUrl.searchParams.get('actorId');
  if (actor && actor !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  const params = req.nextUrl.searchParams;
  try {
    if (
      (params.has('records') && params.get('records') !== '1') ||
      (!params.has('records') && (params.has('period') || params.has('before')))
    )
      throw new Error('INVALID_BUDGET_QUERY');
    const history =
      params.get('records') === '1'
        ? store().moneyBudgetRecords(u.id, {
            period: params.get('period') ?? undefined,
            before: params.get('before') ?? undefined,
          })
        : null;
    // Settlement layers for the same month as history; each layer stays separate from the KRW reservation.
    return json({
      budget: store().moneyBudget(u.id),
      scope: 'own-account',
      ...(history
        ? {
            history,
            settlement: usageSettlement(store()).summary(u.id, history.period),
            settlementNote,
          }
        : {}),
      note: '서버 설정 원화 예약액입니다. 공급사 청구액·환율·실사용 정산이나 실제 과금 상한을 검증한 값이 아닙니다. 실패·중단·비용 미확인도 예약을 유지합니다. history는 선택한 월의 예약 기록이며 budget은 현재 월 설정입니다. 예약 누락·손상은 무료나 예약 해제를 뜻하지 않습니다.',
    });
  } catch (e) {
    if (e instanceof Error && e.message === 'INVALID_BUDGET_QUERY')
      return json({ error: '월(YYYY-MM)과 이전 예약 기록 위치를 확인해 주세요.' }, 400);
    throw e;
  }
}
