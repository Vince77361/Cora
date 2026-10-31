import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { igOf } from '@/features/publishing/server';
import {
  ClientAccounts,
  clientAccountsInput,
  clientAccountsQuery,
  validateBindingVersion,
} from '@/features/brands/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function service() {
  const s = store(),
    ig = igOf(s);
  return s.module('client-accounts', db => new ClientAccounts(db, s, ig));
}
const uuid = /^[\da-f-]{36}$/i;
const idOf = (v: string) => {
  if (!uuid.test(v)) throw new ApiError('VALIDATION_FAILED', '고객사 ID를 확인해 주세요.', 400);
  return v;
};
const mapError = legacyErrors({
  NOT_FOUND: { status: 404, message: '고객사나 계정을 찾을 수 없습니다.' },
  CONFLICT: { status: 409, message: '계정 연결이 변경되었습니다. 새로고침 후 다시 선택해 주세요.' },
});
export const GET = defineRoute({
  auth: 'required',
  input: clientAccountsQuery,
  mapError,
  handler: async ({ input, user }) => service().view(user.id, idOf(input.clientId)),
});
export const POST = defineRoute({
  auth: 'required',
  input: clientAccountsInput,
  mapError,
  handler: async ({ input: b, user }) => {
    const id = idOf(b.clientId),
      s = service(),
      expected = validateBindingVersion(b.expectedBinding);
    if (b.action === 'bind') s.bind(user.id, id, b.igUserId as string, expected);
    else {
      if (!expected)
        throw new ApiError('VALIDATION_FAILED', '해제할 연결 ID와 버전이 필요합니다.', 400);
      s.unbind(user.id, id, expected);
    }
    return s.view(user.id, id);
  },
});
