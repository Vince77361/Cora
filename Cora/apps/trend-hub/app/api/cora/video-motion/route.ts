import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { renderMotionRequest, videoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
export const maxDuration = 150;
/** F047: POST {title, lines[<=6], seconds 5-30, ratio, background?, color?, accent?, bgm?, strict?}. Result is a normal video item (download via /api/cora/video/:id). */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors('렌더 실패'),
  handler: async ({ input, user }) => renderMotionRequest(user.id, input),
});
