import { z } from 'zod';
import { created, defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import {
  cutClip,
  parseClipRequest,
  videoErrors,
  videoStore,
  withUserLock,
} from '@/features/video/server';
export const runtime = 'nodejs';
export const maxDuration = 320;
export const GET = defineRoute({
  auth: 'required',
  input: z.object({ sourceId: z.string().optional() }),
  handler: async ({ input, user }) => ({ clips: videoStore().listClips(user.id, input.sourceId) }),
});
/** POST {sourceId, segments:[index,...], pad?, burn?, track?, lang?, style?}. The clip spans the earliest selected start to the latest selected end. */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors('클립 자르기 실패'),
  handler: async ({ input: b, user }) =>
    withUserLock(user.id, async () => {
      if (typeof b.sourceId !== 'string') throw new Error('원본 영상이 필요합니다.');
      const r = await cutClip(user.id, b.sourceId, parseClipRequest(b));
      return created({ ...r, url: `/api/cora/video-clips/${r.clip.id}` });
    }),
});
