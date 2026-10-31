import { z } from 'zod';
import { store } from '@/lib/db/store';
import { user as sessionUser } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { savedFilesAct, savedFilesErrors, savedFilesRead } from '@/features/library/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 조회 쿼리는 종류마다 허용 키가 달라 savedFilesRead가 검사한다.
export const GET = defineRoute({
  auth: 'required',
  input: z.object({}).loose(),
  mapError: savedFilesErrors,
  handler: async ({ user, req }) =>
    savedFilesRead(store(), user.id, req.nextUrl.searchParams, () => sessionUser(req)?.id),
});
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  maxBytes: 32768,
  tooLarge: '요청이 너무 큽니다.',
  mapError: savedFilesErrors,
  handler: async ({ input, user, req }) =>
    savedFilesAct(store(), user.id, input, () => sessionUser(req)?.id),
});
