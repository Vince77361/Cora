import { defineRoute } from '@/lib/http/route';
import { attachSrt, readBytes, SRT_MAX_BYTES, videoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
/** POST the SRT file as the raw body (text/plain, UTF-8, <=1MB). Returns the parsed segments. */
export const POST = defineRoute({
  auth: 'required',
  mapError: videoErrors(),
  handler: async ({ user, params, req }) => ({
    segments: attachSrt(user.id, params.id, (await readBytes(req, SRT_MAX_BYTES)).toString('utf8')),
  }),
});
