import { z } from 'zod';
import { user as sessionUser } from '@/lib/http/http';
import { created, defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { shortsAct, shortsErrors, shortsRead } from '@/features/video/server';
export const runtime = 'nodejs';
export const maxDuration = 900;
/** GET ?sourceId= : saved plans, theme presets and whether local transcription is available. */
export const GET = defineRoute({
  auth: 'required',
  input: z.object({
    sourceId: z.string().optional(),
    planId: z.string().optional(),
    candidateIndex: z.string().optional(),
  }),
  mapError: shortsErrors,
  handler: async ({ input, user }) => shortsRead(user.id, input),
});
// 동작별 요청 모양은 shortsAct 위의 설명을 본다.
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: shortsErrors,
  handler: async ({ input, user, req }) => {
    const r = await shortsAct(user.id, input, () => sessionUser(req)?.id);
    return r.created ? created(r.data) : r.data;
  },
});
