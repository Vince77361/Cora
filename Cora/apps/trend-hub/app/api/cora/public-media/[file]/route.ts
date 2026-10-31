import { NextRequest } from 'next/server';
import { store } from '@/lib/cora/store';
import { PublicMedia } from '@/lib/cora/publishing/public-media';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** 자동 게시용 공개 JPEG. 토큰이 곧 비밀이고 48시간 뒤에는 404. 로그인·쿠키를 보지 않는다. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ file: string }> }) {
  const { file } = await ctx.params;
  const m = /^([A-Za-z0-9_-]{43})\.jpg$/.exec(file);
  const bytes = m
    ? store()
        .module('public-media', db => new PublicMedia(db))
        .get(m[1])
    : null;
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
}
