import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { COOKIE, json } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { accountDeleteInput, AccountService } from '@/features/auth/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const service = () => store().module('account', db => new AccountService(db));
/** GET: download everything Cora stores for this account (secrets removed). */
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) =>
    new Response(JSON.stringify(service().export(user.id), null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cora-account-export.json"',
      },
    }),
});
/** POST {action:'delete', password, confirm:'탈퇴'}: re-checks the password, deletes the account content, ends the session. */
export const POST = defineRoute({
  auth: 'required',
  input: accountDeleteInput,
  mapError: legacyErrors(),
  handler: async ({ input, user }) => {
    try {
      store().login(user.email, input.password ?? '');
    } catch {
      throw new ApiError('FORBIDDEN', '비밀번호가 맞지 않습니다.', 403);
    }
    const r = await service().delete(user.id);
    const res = json({ ok: true, deleted: r.deleted, retained: r.retained });
    res.cookies.set(COOKIE, '', { path: '/', maxAge: 0 });
    return res;
  },
});
