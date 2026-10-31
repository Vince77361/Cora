import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { clientScope } from '@/lib/cora/client-scope';
import { clientSkills } from '@/lib/cora/client-skills';
import { releaseDenial } from '@/lib/cora/release';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function failure(e: unknown) {
  const m = e instanceof Error ? e.message : '스킬을 확인해 주세요.';
  return json(
    {
      error:
        m === 'NOT_FOUND'
          ? '스킬 또는 작업을 찾을 수 없습니다.'
          : m === 'CONFLICT'
            ? '스킬 또는 작업 버전이 바뀌었거나 사용 중지됐습니다. 현재 저장본을 다시 확인해 주세요.'
            : m,
    },
    m === 'NOT_FOUND' ? 404 : m === 'CONFLICT' ? 409 : 400
  );
}
function requiredClient(value: unknown) {
  const id = clientScope(value);
  if (!id) throw new Error('고객사를 선택해 주세요.');
  return id;
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const q = req.nextUrl.searchParams,
      client = requiredClient(q.get('clientId')),
      service = clientSkills();
    if (q.has('useId')) return json(service.use(u.id, client, q.get('useId')!));
    if (q.has('id'))
      return json(
        service.get(
          u.id,
          client,
          q.get('id')!,
          q.has('version') ? Number(q.get('version')) : undefined
        )
      );
    return json({ clientId: client, skills: service.list(u.id, client) });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req),
      denied = releaseDenial('/api/cora/client-skills', 'POST', b);
    if (denied) return json({ error: denied }, 404);
    const client = requiredClient(b.clientId),
      service = clientSkills();
    if (b.action === 'save')
      return json({ skill: service.save(u.id, client, b.fields, b.id, b.expectedVersion) }, 201);
    if (b.action === 'prepare-use')
      return json(
        {
          use: service.prepareUse(
            u.id,
            client,
            b.id,
            b.expectedVersion,
            b.projectId,
            b.projectVersion
          ),
        },
        201
      );
    throw new Error('지원하지 않는 스킬 작업입니다.');
  } catch (e) {
    return failure(e);
  }
}
