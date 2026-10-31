import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { created, defineRoute } from '@/lib/http/route';
import {
  idQuery,
  simulationAct,
  simulationInput,
  simulationRead,
} from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  input: idQuery,
  handler: async ({ input, user }) => simulationRead(store(), user.id, input.id),
});
export const POST = defineRoute({
  auth: 'required',
  input: simulationInput,
  mapError: legacyErrors({ NOT_FOUND: { status: 404, message: '모의 작업을 찾을 수 없습니다.' } }),
  handler: async ({ input, user }) => {
    const r = await simulationAct(store(), user.id, input);
    return r.created ? created(r.data) : r.data;
  },
});
