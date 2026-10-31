import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/cora/store';
import { user } from '@/lib/cora/http';
import { igOf } from '@/lib/cora/instagram-connect';
import { instagramCallback } from '@/lib/cora/instagram-callback';
import { instagramOAuthConfig } from '@/lib/cora/instagram-oauth-config';
import { instagramReturnPath } from '@/lib/cora/instagram-return';
import { isCreatorState, creatorFinish } from '@/features/creator-tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Tokens, codes, state, and provider messages never appear on the return page. */
export async function GET(req: NextRequest) {
  const u = user(req),
    p = req.nextUrl.searchParams,
    s = store(),
    config = instagramOAuthConfig();
  const correctHost =
    !config.configured || req.headers.get('host') === new URL(process.env.CORA_ORIGIN!).host;
  // 크리에이터 연결 링크(유비 10/30): state가 그 흐름의 것이면 로그인 없이 처리한다.
  const creator = correctHost && isCreatorState(s, p.get('state'));
  const path = creator
    ? await creatorFinish(s, { code: p.get('code'), state: p.get('state'), denied: p.has('error') })
    : correctHost
      ? await instagramCallback(
          igOf(s),
          u?.id ?? null,
          { code: p.get('code'), state: p.get('state'), denied: p.has('error') },
          (actor, id) => !!s.clients.get(actor, id)
        )
      : instagramReturnPath('failed');
  // The registered HTTPS origin survives Next's internal localhost normalization.
  const origin = config.configured ? process.env.CORA_ORIGIN! : req.nextUrl.origin;
  const response = NextResponse.redirect(new URL(path, origin));
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
