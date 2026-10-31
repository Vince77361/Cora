import { NextRequest } from 'next/server';
import { json, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { homeSummary } from '@/lib/cora/home-summary';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다. 다시 로그인해 주세요.' }, 409);
  try {
    return json(homeSummary(store(), u.id, req.nextUrl.searchParams.get('clientId') ?? ''));
  } catch (e) {
    const missing = e instanceof Error && e.message === 'NOT_FOUND';
    return json(
      {
        error: missing
          ? '고객사를 찾을 수 없습니다.'
          : '저장 현황을 읽지 못했습니다. 기존 콘텐츠와 실행 기록에서 확인해 주세요.',
      },
      missing ? 404 : 500
    );
  }
}
