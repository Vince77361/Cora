import { NextRequest } from 'next/server';
import { store } from '@/lib/db/store';
import { imageBytes } from '@/features/brands/server';
import { cardThumbnail } from '@/features/card-editor/server';
import { validateDraft } from '@/features/card-editor/server';
import { savedLogoLayout } from '@/features/card-editor/server';
import { json, user, sameOrigin, body } from '@/lib/http/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
export async function GET(req: NextRequest, ctx: Ctx) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  // 결과 3열 카드의 그림: 저장본 첫 장(열 수 있는 콘텐츠만).
  if (req.nextUrl.searchParams.get('thumb') === '1') {
    const p = store().getAccessible(u.id, (await ctx.params).id);
    if (!p) return json({ error: '작업을 찾을 수 없습니다.' }, 404);
    try {
      return new Response(new Uint8Array(await cardThumbnail(p.id + ':' + p.version, p)), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' },
      });
    } catch {
      return json({ error: '그림을 만들지 못했습니다.' }, 500);
    }
  }
  const slideParam = req.nextUrl.searchParams.get('image');
  // D121: 카드 사진 한 장의 파일(열 수 있는 콘텐츠만).
  if (slideParam !== null) {
    const p = store().getAccessible(u.id, (await ctx.params).id),
      img = p?.slides[Number(slideParam)]?.image,
      file = img ? imageBytes(img) : null;
    return file
      ? new Response(new Uint8Array(file.bytes), {
          headers: { 'Content-Type': file.type, 'Cache-Control': 'private, max-age=300' },
        })
      : json({ error: '사진을 찾을 수 없습니다.' }, 404);
  }
  if (req.nextUrl.searchParams.get('format') !== 'logo-layout') {
    const p = store().getAccessible(u.id, (await ctx.params).id);
    return p ? json({ project: p }) : json({ error: '작업을 찾을 수 없습니다.' }, 404);
  }
  try {
    const q = req.nextUrl.searchParams,
      allowed = ['format', 'actorId', 'clientId', 'version', 'snapshotHash'];
    if (
      [...q.keys()].some(k => !allowed.includes(k)) ||
      allowed.some(k => q.getAll(k).length !== 1) ||
      q.get('actorId') !== u.id
    )
      throw new Error('INVALID_LOGO_LAYOUT');
    const raw = q.get('version')!;
    if (!/^[1-9][0-9]*$/.test(raw)) throw new Error('INVALID_LOGO_LAYOUT');
    const id = (await ctx.params).id;
    const out = savedLogoLayout(
      store(),
      u.id,
      id,
      q.get('clientId') || null,
      Number(raw),
      q.get('snapshotHash')!,
      () => user(req)?.id === u.id
    );
    return json(out);
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    return json(
      {
        error:
          m === 'UNAUTHORIZED'
            ? '현재 로그인으로 다시 확인해 주세요.'
            : m === 'NOT_FOUND'
              ? '작업을 찾을 수 없습니다.'
              : m === 'CONFLICT'
                ? '저장 버전이나 내용이 바뀌었습니다. 저장본을 다시 확인해 주세요.'
                : '로고 배치를 확인할 사용자·고객사·저장 버전과 전체 저장 내용 해시를 확인해 주세요.',
      },
      m === 'UNAUTHORIZED' ? 401 : m === 'NOT_FOUND' ? 404 : m === 'CONFLICT' ? 409 : 400
    );
  }
}
export async function PUT(req: NextRequest, ctx: Ctx) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    if (!Number.isInteger(b.version)) return json({ error: '저장 버전이 필요합니다.' }, 400);
    const id = (await ctx.params).id;
    if (user(req)?.id !== u.id) return json({ error: '현재 로그인으로 다시 확인해 주세요.' }, 401);
    const p = store().saveAccessible(
      u.id,
      validateDraft(b),
      id,
      b.version,
      () => user(req)?.id === u.id
    );
    return p
      ? json({ project: store().getAccessible(u.id, id) ?? p })
      : json({ error: '작업을 찾을 수 없습니다.' }, 404);
  } catch (e) {
    return e instanceof Error && e.message === 'UNAUTHORIZED'
      ? json({ error: '현재 로그인으로 다시 확인해 주세요.' }, 401)
      : e instanceof Error && e.message === 'CONFLICT'
        ? json(
            {
              error:
                '다른 창에서 수정했습니다. 이 창의 JSON을 먼저 내려받고 저장본을 다시 열어 주세요.',
            },
            409
          )
        : json({ error: e instanceof Error ? e.message : '저장 실패' }, 400);
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    if (!Number.isInteger(b.version)) return json({ error: '저장 버전이 필요합니다.' }, 400);
    return store().delete(u.id, (await ctx.params).id, b.version)
      ? json({ deleted: true })
      : json({ error: '작업을 찾을 수 없습니다.' }, 404);
  } catch (e) {
    return json(
      {
        error:
          e instanceof Error && e.message === 'CONFLICT'
            ? '다른 창에서 수정했습니다. 저장본을 다시 열어 주세요.'
            : '삭제 실패',
      },
      409
    );
  }
}
