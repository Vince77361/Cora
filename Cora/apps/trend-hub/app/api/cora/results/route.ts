import { NextRequest, NextResponse } from 'next/server';
import { user, json } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { resultLibrary } from '@/lib/cora/result-library';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const params = req.nextUrl.searchParams;
  if (params.get('actorId') !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    const data = resultLibrary(store(), u.id, params.get('clientId') ?? '', {
      q: params.get('q') ?? undefined,
      status: params.get('status') ?? undefined,
      availability: params.get('availability') ?? undefined,
      folder: params.get('folder') ?? undefined,
      tag: params.get('tag') ?? undefined,
      before: params.get('before') ?? undefined,
    });
    if (params.get('download') === '1')
      return new NextResponse(
        JSON.stringify({ format: 'cora-result-library-v1', ...data }, null, 2),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="cora-results.json"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    return json(data);
  } catch (e) {
    const missing = e instanceof Error && e.message === 'NOT_FOUND';
    return json(
      {
        error: missing
          ? '고객사를 찾을 수 없습니다.'
          : '검색어·상태·폴더·태그·이전 기록 위치를 확인해 주세요.',
      },
      missing ? 404 : 400
    );
  }
}
