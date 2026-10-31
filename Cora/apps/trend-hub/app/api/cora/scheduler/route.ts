import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { created, defineRoute } from '@/lib/http/route';
import { idQuery, schedulerAct, schedulerInput, schedulerRead } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
const mapError = legacyErrors({
  NOT_FOUND: { status: 404, message: '예약 작업을 찾을 수 없습니다.' },
});
export const GET = defineRoute({
  auth: 'required',
  input: idQuery,
  mapError,
  handler: async ({ input, user }) => schedulerRead(store(), user.id, input.id),
});
export const POST = defineRoute({
  auth: 'required',
  input: schedulerInput,
  mapError,
  handler: async ({ input, user }) => {
    const r = await schedulerAct(store(), user.id, input);
    return r.created ? created(r.data) : r.data;
  },
});
