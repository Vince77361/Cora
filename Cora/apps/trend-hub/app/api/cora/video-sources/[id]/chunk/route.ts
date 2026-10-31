import { defineRoute } from '@/lib/http/route';
import { appendChunk, CHUNK_MAX_BYTES, readBytes, videoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
// 본문은 JSON이 아니라 원본 바이트라서 입력 스키마 대신 바이트 상한만 건다.
export const POST = defineRoute({
  auth: 'required',
  mapError: videoErrors(),
  handler: async ({ user, params, req }) => {
    const offset = Number(req.nextUrl.searchParams.get('offset'));
    return appendChunk(user.id, params.id, offset, await readBytes(req, CHUNK_MAX_BYTES));
  },
});
