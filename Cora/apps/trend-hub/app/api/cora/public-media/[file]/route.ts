import { store } from '@/lib/db/store';
import { defineRoute } from '@/lib/http/route';
import { PublicMedia } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** 자동 게시용 공개 JPEG. 토큰이 곧 비밀이고 48시간 뒤에는 404. 로그인·쿠키를 보지 않는다. */
export const GET = defineRoute({
  auth: 'none',
  handler: async ({ params }) => {
    const m = /^([A-Za-z0-9_-]{43})\.jpg$/.exec(params.file);
    const bytes = m
      ? store()
          .module('public-media', db => new PublicMedia(db))
          .get(m[1])
      : null;
    // 사진을 받는 쪽(인스타그램)이 읽는 주소라 본문 없는 404를 그대로 준다.
    if (!bytes)
      return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
});
