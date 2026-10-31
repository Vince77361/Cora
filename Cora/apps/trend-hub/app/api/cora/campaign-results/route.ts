import { NextRequest } from 'next/server';
import { json, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { campaignResults } from '@/lib/cora/campaign-results';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  const raw = req.nextUrl.searchParams.get('version');
  if (!raw || !/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw)))
    return json({ error: '저장된 기획 버전을 선택해 주세요.' }, 400);
  try {
    return json(
      campaignResults(
        store(),
        u.id,
        req.nextUrl.searchParams.get('clientId') ?? '',
        req.nextUrl.searchParams.get('planId') ?? '',
        Number(raw)
      )
    );
  } catch (e) {
    const missing = e instanceof Error && e.message === 'NOT_FOUND';
    return json(
      {
        error: missing
          ? '기획 또는 해당 저장 버전을 찾을 수 없습니다.'
          : '이 버전의 결과 기록을 읽지 못했습니다. 기존 콘텐츠와 실행 기록은 유지합니다.',
      },
      missing ? 404 : 500
    );
  }
}
