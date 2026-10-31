import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { productionClaimAction, productionClaimState } from '@/lib/cora/production-claims';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function fail(e: unknown) {
  const m = e instanceof Error ? e.message : '제작 예약을 처리하지 못했습니다.';
  const labels: Record<string, string> = {
    RESULT_EXISTS:
      '이 제작 요청은 편집 초안 결과가 이미 저장됐습니다. 새 예약이나 실행을 시작하지 않습니다.',
    NOT_FOUND: '고객사 또는 제작 요청을 찾을 수 없습니다.',
    CONFLICT: '제작 요청이나 예약 버전이 바뀌었습니다. 현재 상태를 다시 확인해 주세요.',
    STALE_CONTEXT: '취소되었거나 기획·자료·브랜드 조건이 바뀌어 제작할 수 없습니다.',
    LEASE_BUSY: '다른 실행자가 이 제작 요청을 예약했습니다.',
    LEASE_EXPIRED:
      '예약이 만료되거나 해제됐습니다. 실행 중단을 확인하고 명시 해제해야 새 예약을 만들 수 있습니다.',
    LEASE_FORBIDDEN: '이 실행자의 제작 예약을 사용할 권한이 없습니다.',
  };
  return json(
    { error: labels[m] ?? m },
    m === 'NOT_FOUND'
      ? 404
      : m === 'LEASE_FORBIDDEN'
        ? 403
        : ['RESULT_EXISTS', 'CONFLICT', 'STALE_CONTEXT', 'LEASE_BUSY', 'LEASE_EXPIRED'].includes(m)
          ? 409
          : 400
  );
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    return json(
      productionClaimState(
        store(),
        u.id,
        req.nextUrl.searchParams.get('clientId') ?? '',
        req.nextUrl.searchParams.get('requestId') ?? ''
      )
    );
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  try {
    const v = await body(req);
    if (v.actorId !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
    if (typeof v.clientId !== 'string') throw new Error('고객사를 확인해 주세요.');
    return json(productionClaimAction(store(), u.id, v.clientId, v));
  } catch (e) {
    return fail(e);
  }
}
