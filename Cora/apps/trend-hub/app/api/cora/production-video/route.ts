import { store } from '@/lib/db/store';
import { user as sessionUser } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { productionVideo, productionVideoErrors } from '@/features/video/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  maxBytes: 32768,
  tooLarge: '요청이 너무 큽니다.',
  mapError: productionVideoErrors,
  handler: async ({ input, user, req }) =>
    productionVideo(store(), user.id, input, () => sessionUser(req)?.id),
});
