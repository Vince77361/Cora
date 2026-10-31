import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/cora/store';
import { json, user, sameOrigin } from '@/lib/cora/http';
import { igOf } from '@/lib/cora/instagram-connect';
import { requireInstagramRequest } from '@/lib/cora/instagram-oauth-config';
import { instagramReadiness } from '@/lib/cora/instagram-readiness';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** GET → redirect to Instagram's consent page (?json=1 returns {url, status} instead). Needs CORA_IG_APP_ID, CORA_IG_APP_SECRET, CORA_IG_REDIRECT_URI, CORA_SECRET_KEY. */
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const ig = igOf(store());
  const address = {
    url: req.url,
    host: req.headers.get('host'),
    origin: req.headers.get('origin'),
    referer: req.headers.get('referer'),
  };
  if (req.nextUrl.searchParams.get('setup') === '1')
    return json(instagramReadiness(process.env, address));
  if (req.nextUrl.searchParams.get('status') === '1') return json(ig.status(u.id));
  try {
    requireInstagramRequest(process.env, address);
    const clientId = req.nextUrl.searchParams.get('clientId') ?? '';
    if (clientId && !store().clients.get(u.id, clientId))
      return json({ error: '소유한 고객사를 확인해 주세요.' }, 404);
    const access = req.nextUrl.searchParams.get('access') === 'manage' ? 'manage' : 'read';
    const url = ig.start(u.id, access, clientId);
    return req.nextUrl.searchParams.get('json') === '1'
      ? json({ url, access })
      : NextResponse.redirect(url);
  } catch (e) {
    return json({ error: (e as Error).message }, (e as { status?: number }).status ?? 400);
  }
}
/** POST {action:'disconnect', igUserId?} removes one connected account (or all when no id). */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const b = await req.json().catch(() => ({}));
  if (b?.action !== 'disconnect') return json({ error: '지원하지 않는 요청입니다.' }, 400);
  return json({
    disconnected: igOf(store()).disconnect(
      u.id,
      typeof b.igUserId === 'string' && b.igUserId ? b.igUserId : undefined
    ),
  });
}
