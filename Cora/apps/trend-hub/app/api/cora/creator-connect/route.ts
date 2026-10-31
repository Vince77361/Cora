// 크리에이터 연결 링크(로그인 없음): GET ?invite (브랜드·묶음 이름·연결 상태), POST {invite, action:'start'|'disconnect'}.
// 링크 토큰이 곧 권한이다. 토큰·계정 ID는 내보내지 않는다.
import { NextRequest } from 'next/server';
import { body, json, sameOrigin } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { inviteView, creatorStart, creatorDisconnect } from '@/features/creator-tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const invite = (v: unknown) => (typeof v === 'string' ? v.slice(0, 80) : '');
export function GET(req: NextRequest) {
  return json(inviteView(store(), invite(req.nextUrl.searchParams.get('invite'))));
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  try {
    const b = await body(req),
      token = invite(b.invite);
    if (b.action === 'start') return json({ url: creatorStart(store(), token) });
    if (b.action === 'disconnect')
      return json({
        disconnected: creatorDisconnect(store(), token),
        ...inviteView(store(), token),
      });
    throw new Error('지원하지 않는 작업입니다.');
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : '요청을 처리하지 못했습니다.' }, 400);
  }
}
