import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { removeSource, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
const notFound = () => new ApiError('NOT_FOUND', '원본 영상을 찾을 수 없습니다.', 404);
/** Source details including the subtitle segments [{index,start,end,text}] the clip request selects from. */
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    const s = videoStore().getSource(user.id, params.id);
    if (!s) throw notFound();
    const { srt, ...rest } = s;
    return { source: rest, segments: srt ?? [] };
  },
});
export const DELETE = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    if (!(await removeSource(user.id, params.id))) throw notFound();
    return { deleted: true };
  },
});
