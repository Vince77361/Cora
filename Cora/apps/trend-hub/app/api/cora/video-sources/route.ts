import { created, defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { beginSource, CHUNK_MAX_BYTES, videoErrors, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
const brief = ({
  srt,
  ...s
}: ReturnType<ReturnType<typeof videoStore>['listSources']>[number]) => ({
  ...s,
  segmentCount: srt?.length ?? 0,
});
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => ({ sources: videoStore().listSources(user.id).map(brief) }),
});
/**
 * E207 upload protocol (chunked, because Next middleware buffers request bodies and a single 200 MB body would be cut):
 * 1) POST {name, size<=200MB} here -> {source:{id}, chunkBytes}. 2) POST /video-sources/:id/chunk?offset=N with the raw bytes (<=8MB) until received==size.
 * 3) POST /video-sources/:id/complete (ffprobe check). 4) POST /video-sources/:id/srt with the SRT text (<=1MB).
 */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors(),
  handler: async ({ input, user }) =>
    created({ source: brief(beginSource(user.id, input)), chunkBytes: CHUNK_MAX_BYTES }),
});
