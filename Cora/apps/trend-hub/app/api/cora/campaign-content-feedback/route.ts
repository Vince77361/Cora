import { NextRequest } from 'next/server';
import { json, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { campaignContentFeedback } from '@/lib/cora/campaign-content-feedback';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    return json(
      campaignContentFeedback(store(), u.id, req.nextUrl.searchParams.get('clientId') ?? '')
    );
  } catch (e) {
    const missing = e instanceof Error && e.message === 'NOT_FOUND';
    return json(
      {
        error: missing
          ? '브랜드를 찾을 수 없습니다.'
          : '콘텐츠 피드백을 읽지 못했습니다. 기존 기록은 유지합니다.',
      },
      missing ? 404 : 500
    );
  }
}
