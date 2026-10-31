import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { checkNarration, timeline, videoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
/** F051: POST {scenes:[{seconds,subtitle}], rate?} -> warnings and a suggested seconds array. Nothing is applied or saved. */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors(),
  handler: async ({ input: b }) => {
    const scenes = Array.isArray(b.scenes)
      ? timeline(b.scenes.length, b.scenes)
      : timeline(0, b.scenes as never);
    return {
      ...checkNarration(scenes, typeof b.rate === 'number' ? b.rate : undefined),
      applied: false,
    };
  },
});
