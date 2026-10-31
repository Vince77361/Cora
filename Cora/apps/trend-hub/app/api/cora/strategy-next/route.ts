import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { nextTaskHolds, decideNextTask } from '@/lib/cora/strategy-next-holds';
import { releaseDenial } from '@/lib/cora/release';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function failure(e: unknown) {
  const code = e instanceof Error ? e.message : '';
  const messages: Record<string, [number, string]> = {
    UNAUTHORIZED: [401, '현재 로그인을 다시 확인해 주세요.'],
    NOT_FOUND: [404, '추천을 확인하거나 변경할 권한이 없습니다.'],
    STALE_NEXT_TASK: [409, '추천의 근거가 바뀌었습니다. 현재 저장본의 추천을 다시 확인해 주세요.'],
    CONFLICT: [409, '추천 상태가 바뀌었습니다. 다시 요청하지 말고 현재 상태를 조회해 주세요.'],
    REQUIRED_TASK: [400, '제작 전 확인이 필요한 작업은 보류할 수 없습니다.'],
  };
  const [status, error] = messages[code] ?? [400, '추천과 선택한 작업 정보를 확인해 주세요.'];
  return json({ error }, status);
}
export function GET(req: NextRequest) {
  const actor = user(req);
  if (!actor) return failure(new Error('UNAUTHORIZED'));
  try {
    const q = req.nextUrl.searchParams;
    if (
      [...q.keys()].some(k => !['actorId', 'clientId'].includes(k)) ||
      q.getAll('actorId').length !== 1 ||
      q.getAll('clientId').length !== 1
    )
      throw new Error('INVALID');
    if (q.get('actorId') !== actor.id) throw new Error('UNAUTHORIZED');
    return json(nextTaskHolds(store(), actor.id, q.get('clientId')!, () => user(req)?.id ?? null));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const initial = user(req);
  if (!initial) return failure(new Error('UNAUTHORIZED'));
  try {
    const input = await body(req),
      actor = user(req);
    if (!actor || actor.id !== initial.id || input.actorId !== actor.id)
      throw new Error('UNAUTHORIZED');
    const denied = releaseDenial('/api/cora/strategy-next', 'POST', input);
    if (denied) return json({ error: denied }, 404);
    return json(decideNextTask(store(), actor.id, input, () => user(req)?.id ?? null));
  } catch (e) {
    return failure(e);
  }
}
