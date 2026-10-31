import { NextResponse } from 'next/server';
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { resultLibrary, resultsQuery } from '@/features/library/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  input: resultsQuery,
  mapError: legacyErrors(
    { NOT_FOUND: { status: 404, message: '고객사를 찾을 수 없습니다.' } },
    '검색어·상태·폴더·태그·이전 기록 위치를 확인해 주세요.'
  ),
  handler: async ({ input: q, user }) => {
    assertSameActor(q.actorId, user);
    const data = resultLibrary(store(), user.id, q.clientId ?? '', {
      q: q.q,
      status: q.status,
      availability: q.availability,
      folder: q.folder,
      tag: q.tag,
      before: q.before,
    });
    if (q.download === '1')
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
    return data;
  },
});
