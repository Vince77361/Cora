// 인플루언서 성과 추적: GET ?clientId (묶음·게시물·추이·합계·연결), POST {clientId, action:'create-group'|'add-post'|'remove-post'|'refresh'|'create-invite'|'remove-connection'}.
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { trackingState, trackingAction, refreshPost } from '@/features/creator-tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const fail = (e: unknown) => {
  const m = e instanceof Error ? e.message : '요청을 처리하지 못했습니다.';
  const missing = m === 'NOT_FOUND' || m === 'UNAUTHORIZED';
  return json({ error: missing ? '찾을 수 없습니다.' : m }, missing ? 404 : 400);
};
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    return json(trackingState(store(), u.id, req.nextUrl.searchParams.get('clientId') ?? ''));
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req),
      client = typeof b.clientId === 'string' ? b.clientId : '';
    if (b.action === 'refresh') {
      await refreshPost(store(), u.id, client, typeof b.postId === 'string' ? b.postId : '');
      return json(trackingState(store(), u.id, client));
    }
    return json(trackingAction(store(), u.id, client, b));
  } catch (e) {
    return fail(e);
  }
}
