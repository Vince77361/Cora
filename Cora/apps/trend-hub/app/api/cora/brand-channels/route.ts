// 브랜드 계정 목록: GET ?clientId, POST {clientId, action:'add'|'remove'}.
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { brandChannelsAction, brandChannelsState } from '@/features/brand-channels/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const fail = (e: unknown) => {
  const m = e instanceof Error ? e.message : '요청을 처리하지 못했습니다.';
  return json(
    { error: m === 'NOT_FOUND' || m === 'UNAUTHORIZED' ? '브랜드를 찾을 수 없습니다.' : m },
    m === 'NOT_FOUND' || m === 'UNAUTHORIZED' ? 404 : 400
  );
};
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    return json(brandChannelsState(store(), u.id, req.nextUrl.searchParams.get('clientId') ?? ''));
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    return json(
      brandChannelsAction(store(), u.id, typeof b.clientId === 'string' ? b.clientId : '', b)
    );
  } catch (e) {
    return fail(e);
  }
}
