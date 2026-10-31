import { NextRequest } from 'next/server';
import { brandPhotos } from '@/features/brands/server';
import { store } from '@/lib/db/store';
import { validateDraft } from '@/features/card-editor/server';
import { json, user, sameOrigin, body } from '@/lib/http/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  // D121: 이 브랜드 저장 콘텐츠의 사진 목록(위치·해시만). 내가 열 수 있는 콘텐츠만 본다.
  const q = req.nextUrl.searchParams;
  if (q.get('photos') === '1') {
    const clientId = q.get('clientId') ?? '';
    const s = store();
    const ids = [...s.list(u.id), ...s.sharedProjects(u.id)]
      .filter(p => (p.clientId ?? '') === clientId)
      .slice(0, 60)
      .map(p => p.id);
    return json({
      photos: brandPhotos(
        ids.map(id => s.getAccessible(u.id, id)).filter((p): p is NonNullable<typeof p> => !!p),
        clientId
      ),
    });
  }
  return json({ projects: [...store().list(u.id), ...store().sharedProjects(u.id)] });
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const input = await body(req);
    if (user(req)?.id !== u.id) return json({ error: '현재 로그인으로 다시 확인해 주세요.' }, 401);
    return json(
      {
        project: store().saveNewAccessible(
          u.id,
          validateDraft(input),
          () => user(req)?.id === u.id
        ),
      },
      201
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : '저장 실패';
    return json(
      {
        error:
          message === 'UNAUTHORIZED'
            ? '현재 로그인으로 다시 확인해 주세요.'
            : message === 'NOT_FOUND'
              ? '고객사를 찾을 수 없습니다.'
              : message,
      },
      message === 'UNAUTHORIZED' ? 401 : message === 'NOT_FOUND' ? 404 : 400
    );
  }
}
