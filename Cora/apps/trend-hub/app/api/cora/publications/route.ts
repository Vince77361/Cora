import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { created, defineRoute } from '@/lib/http/route';
import { publicationsAct, publicationsInput, publicationsRead } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => publicationsRead(store(), user.id),
});
export const POST = defineRoute({
  auth: 'required',
  input: publicationsInput,
  mapError: legacyErrors({ NOT_FOUND: { status: 404, message: '검토 요청을 찾을 수 없습니다.' } }),
  handler: async ({ input, user, req }) => {
    const r = publicationsAct(store(), user.id, req.method, input);
    return r.created ? created(r.data) : r.data;
  },
});
