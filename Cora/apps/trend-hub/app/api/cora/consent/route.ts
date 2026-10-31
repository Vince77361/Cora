// 작업 17: 내 동의 상태 읽기와 동의하기.
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { consentInput, consentModule } from '@/features/auth/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => ({ consent: consentModule(store()).status(user.id) }),
});
export const POST = defineRoute({
  auth: 'required',
  input: consentInput,
  mapError: legacyErrors(),
  handler: async ({ input, user }) => ({
    consent: consentModule(store()).agree(user.id, input.version),
  }),
});
