import { NextRequest, NextResponse } from 'next/server';
import { body, user, sameOrigin } from '@/lib/http/http';
import { needsReleaseBody, releaseDenial } from '@/lib/http/release';
import { legacyRedirect } from '@/lib/http/redirects';
import { isCoraPublicPath, legacyAccess } from '@/lib/http/legacy-access';
export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const moved = legacyRedirect(path, req.nextUrl.search);
  // 요청받은 주소의 출처를 그대로 쓴다(개발 서버만 127.0.0.1을 localhost로 바꿔 보낸다).
  if (moved) return NextResponse.redirect(new URL(moved, req.url), 307);
  let scopeError = releaseDenial(path, req.method);
  if (!scopeError && needsReleaseBody(path, req.method)) {
    // 영상 문서 저장은 사진을 여러 장 담아 12MB까지 받는다(라우트와 같은 상한).
    try {
      scopeError = releaseDenial(
        path,
        req.method,
        await body(req.clone(), path === '/api/cora/video-editor' ? 12_000_000 : undefined)
      );
    } catch {
      return NextResponse.json({ error: '요청 형식 또는 크기를 확인해 주세요.' }, { status: 400 });
    }
  }
  if (scopeError)
    return NextResponse.json(
      { error: scopeError },
      { status: 404, headers: { 'Cache-Control': 'private, no-store' } }
    );
  if (isCoraPublicPath(req.nextUrl.pathname)) return NextResponse.next();
  const operator = process.env.CORA_LEGACY_OPERATOR_ID;
  const denied = legacyAccess(
    operator,
    operator ? user(req)?.id : undefined,
    req.method,
    sameOrigin(req)
  );
  if (!denied) return NextResponse.next();
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
  if (req.nextUrl.pathname.startsWith('/api/'))
    return NextResponse.json({ error: denied.error }, { status: denied.status, headers });
  return new NextResponse(
    `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Cora · 트렌드 작업실</title><body style="font:18px/1.8 system-ui;background:#f7f5ef;color:#205b4a;padding:60px"><h1>Cora 트렌드 작업실</h1><p>${denied.error}</p><a href="/studio">Cora 소재·제작 작업실로 돌아가기</a></body></html>`,
    { status: denied.status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
// Node runtime is required for the same persistent session verifier used by Cora APIs.
export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
