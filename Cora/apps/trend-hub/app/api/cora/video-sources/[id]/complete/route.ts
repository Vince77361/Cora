import { defineRoute } from '@/lib/http/route';
import { completeSource, videoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
export const POST = defineRoute({
  auth: 'required',
  mapError: videoErrors(),
  handler: async ({ user, params }) => {
    const { srt: _srt, ...s } = await completeSource(user.id, params.id);
    return { source: s };
  },
});
