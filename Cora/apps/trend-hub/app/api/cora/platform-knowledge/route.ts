import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { knowledge, Knowledge } from '@/lib/cora/platform/knowledge';
import { PlatformDb } from '@/lib/cora/platform/db';
import { store } from '@/lib/cora/store';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = req.nextUrl.searchParams.get('brand');
    return json({ sources: knowledge().list(u.id, b === null ? undefined : b) });
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const current = () => {
    if (user(req)?.id !== u.id) throw new Error('UNAUTHORIZED');
  };
  try {
    const b = await body(req);
    current();
    if (
      ['file', 'note', 'link', 'delete'].includes(b.action) &&
      b.actorId !== undefined &&
      b.actorId !== u.id
    )
      throw new Error('UNAUTHORIZED');
    const s = store();
    // No await in this transaction. Initialize first-write tables inside it so a denied write rolls them back too.
    function mutate<T>(write: (k: Knowledge) => T): T {
      return s.withClientAccess(u!.id, null, () => {
        current();
        const db = s.module('knowledge-session-db', db => db);
        const k = new Knowledge(new PlatformDb(db).db);
        const value = write(k);
        current();
        return value;
      });
    }
    if (b.action === 'note')
      return json({ source: mutate(k => k.addNote(u.id, b.brand, b.title, b.text)) }, 201);
    if (b.action === 'file')
      return json({ source: mutate(k => k.addFile(u.id, b.brand, b.name, b.content)) }, 201);
    if (b.action === 'link') {
      // The existing one-time fetch runs outside the write lock. Only its final insertion uses current authority.
      const source = await knowledge(s).addLink(u.id, b.brand, b.url, undefined, write =>
        mutate(() => write())
      );
      current();
      return json({ source }, 201);
    }
    if (b.action === 'delete')
      return mutate(k => k.delete(u.id, String(b.id ?? '')))
        ? json({ deleted: true })
        : json({ error: '자료를 찾을 수 없습니다.' }, 404);
    throw new Error('지원하지 않는 작업입니다.');
  } catch (e) {
    if (user(req)?.id !== u.id || (e instanceof Error && e.message === 'UNAUTHORIZED'))
      return json({ error: '로그인이 필요합니다.' }, 401);
    return json({ error: e instanceof Error ? e.message : '지식자료 작업 실패' }, 400);
  }
}
