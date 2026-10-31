import { NextRequest, NextResponse } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { productionRequestAction, productionRequestState } from '@/lib/cora/production-requests';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function fail(e: unknown) {
  const m = e instanceof Error ? e.message : '제작 요청을 처리하지 못했습니다.';
  const labels: Record<string, string> = {
    NOT_FOUND: '고객사 또는 제작 요청을 찾을 수 없습니다.',
    CONFLICT:
      '기획 또는 요청 버전이 바뀌었습니다. 현재 입력은 유지하고 저장본을 새로고침해 주세요.',
    STALE_CONTEXT:
      '자료·운영 방향·브랜드 규칙이 바뀌었습니다. 브리프와 기획을 다시 검토·확정해 주세요.',
  };
  return json(
    { error: labels[m] ?? m },
    m === 'NOT_FOUND' ? 404 : ['CONFLICT', 'STALE_CONTEXT'].includes(m) ? 409 : 400
  );
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    const value = productionRequestState(
      store(),
      u.id,
      req.nextUrl.searchParams.get('clientId') ?? '',
      req.nextUrl.searchParams.get('id') ?? undefined
    );
    if (req.nextUrl.searchParams.get('download') === '1') {
      if (!value.view) throw new Error('NOT_FOUND');
      // Result availability changes after human edits; keep it out of the handoff file.
      const { result: _result, ...handoff } = value.view;
      return new NextResponse(
        JSON.stringify({ format: 'cora-editor-handoff-envelope-v1', request: handoff }, null, 2),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="cora-editor-request.json"',
            'Cache-Control': 'private, no-store',
          },
        }
      );
    }
    return json(value);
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
    return json(productionRequestAction(store(), u.id, v.clientId, v));
  } catch (e) {
    return fail(e);
  }
}
