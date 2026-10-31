import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { renderVideoRequest, videoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
export const maxDuration = 150;
// 요청 모양과 다시 만들기(videoId + expectedVersion) 규칙은 renderVideoRequest에 적혀 있다.
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors('렌더 실패'),
  handler: async ({ input, user }) => renderVideoRequest(user.id, input),
});
