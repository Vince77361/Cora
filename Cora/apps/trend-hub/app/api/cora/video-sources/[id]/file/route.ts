import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { mediaResponse, sourcePath, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
const notFound = () => new ApiError('NOT_FOUND', '원본 영상을 찾을 수 없습니다.', 404);
/** The user's own uploaded scene video, for playback in the editor viewer (Range supported). */
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user, params, req }) => {
    const s = videoStore().getSource(user.id, params.id);
    if (!s || s.status !== 'ready') throw notFound();
    return mediaResponse(sourcePath(user.id, s), s.ext, req.headers.get('range')).catch(() => {
      throw notFound();
    });
  },
});
