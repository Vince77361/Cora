import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import {
  contentFeedbackHistory,
  deactivateContentFeedback,
} from '@/lib/cora/content-feedback-history';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function fail(e: unknown) {
  const m = e instanceof Error ? e.message : '';
  return json(
    {
      error:
        m === 'NOT_FOUND'
          ? '콘텐츠 또는 피드백을 찾을 수 없습니다.'
          : m === 'CONFLICT'
            ? '콘텐츠나 피드백이 바뀌었습니다. 이력을 다시 확인해 주세요.'
            : m === 'OWNER_REQUIRED'
              ? '이 의견의 작성자 또는 브랜드 소유자만 해제할 수 있습니다.'
              : '피드백 요청을 처리하지 못했습니다. 기존 기록은 보존합니다.',
    },
    m === 'NOT_FOUND' ? 404 : m === 'CONFLICT' ? 409 : m === 'OWNER_REQUIRED' ? 403 : 400
  );
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    return json(
      contentFeedbackHistory(
        store(),
        u.id,
        req.nextUrl.searchParams.get('clientId') ?? '',
        req.nextUrl.searchParams.get('projectId') ?? ''
      )
    );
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
    if (b.actorId !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
    return json(deactivateContentFeedback(store(), u.id, b));
  } catch (e) {
    return fail(e);
  }
}
