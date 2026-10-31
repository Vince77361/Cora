import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { user as sessionUser } from '@/lib/http/http';
import { created, defineRoute } from '@/lib/http/route';
import { looseBody, scopedQuery } from '@/lib/schemas/common';
import { z } from 'zod';
import { libraryAct, libraryRead } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const mapError = legacyErrors({
  NOT_FOUND: { status: 404, message: '항목을 찾을 수 없습니다.' },
  CONFLICT: {
    status: 409,
    message: '다른 화면에서 먼저 수정했습니다. 새로 불러온 뒤 다시 수정해 주세요.',
  },
});
export const GET = defineRoute({
  auth: 'required',
  input: scopedQuery.extend({ brand: z.string().optional() }),
  mapError,
  handler: async ({ input, user }) => libraryRead(store(), user.id, input),
});
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError,
  handler: async ({ input, user, req }) => {
    const r = libraryAct(store(), user.id, input, () => sessionUser(req)?.id);
    return r.created ? created(r.data) : r.data;
  },
});
