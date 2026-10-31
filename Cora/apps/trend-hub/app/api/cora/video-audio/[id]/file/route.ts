import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { audioPath, mediaResponse, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
const notFound = () => new ApiError('NOT_FOUND', '배경음악을 찾을 수 없습니다.', 404);
/** The user's own uploaded music, for background music playback in the editor viewer (Range supported). */
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user, params, req }) => {
    const row = videoStore().getAudio(user.id, params.id);
    if (!row) throw notFound();
    return mediaResponse(audioPath(user.id, row), row.ext, req.headers.get('range')).catch(() => {
      throw notFound();
    });
  },
});
