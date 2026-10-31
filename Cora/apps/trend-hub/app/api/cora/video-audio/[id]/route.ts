import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { removeAudio } from '@/features/video/server';
export const runtime = 'nodejs';
export const DELETE = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    if (!(await removeAudio(user.id, params.id).catch(() => false)))
      throw new ApiError('NOT_FOUND', '배경음악을 찾을 수 없습니다.', 404);
    return { deleted: true };
  },
});
