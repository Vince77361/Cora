import { store } from '@/lib/db/store';
import { textAiState } from '@/lib/ai/gateway';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { allowAuth, COOKIE, json, user } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { consentModule, LEGAL_VERSION, sessionInput } from '@/features/auth/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// textAi: AI 글쓰기가 꺼진 서버면 버튼 옆에 미리 이유를 보여 준다.
export const GET = defineRoute({
  auth: 'none',
  handler: async ({ req }) => ({ user: user(req) ?? null, textAi: textAiState() }),
});
export const POST = defineRoute({
  auth: 'none',
  input: sessionInput,
  mapError: legacyErrors(),
  handler: async ({ input: b, req }) => {
    if (!allowAuth(req))
      throw new ApiError('RATE_LIMITED', '시도가 많습니다. 잠시 후 다시 해 주세요.', 429);
    if (b.mode === 'signup' && b.ageConfirmed !== true)
      throw new ApiError(
        'BAD_REQUEST',
        '만 14세 이상만 가입할 수 있어요. 나이 확인에 체크해 주세요.',
        400
      );
    const account =
      b.mode === 'signup'
        ? store().signup(b.email, b.password)
        : store().login(b.email, b.password);
    // 작업 17: 가입할 때 체크한 동의를 그 판으로 기록한다(안 했으면 로그인 뒤 동의 띠가 뜬다).
    if (b.mode === 'signup' && b.consent === LEGAL_VERSION)
      consentModule(store()).agree(account.id, LEGAL_VERSION);
    const token = store().createSession(account.id);
    const res = json({ user: account });
    res.cookies.set(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: new URL(req.headers.get('origin') || req.url).protocol === 'https:',
      path: '/api/cora',
      maxAge: 7 * 86400,
    });
    return res;
  },
});
export const DELETE = defineRoute({
  auth: 'none',
  handler: async ({ req }) => {
    store().logout(req.cookies.get(COOKIE)?.value ?? '');
    const res = json({ ok: true });
    res.cookies.set(COOKIE, '', { path: '/api/cora', maxAge: 0, httpOnly: true, sameSite: 'lax' });
    return res;
  },
});
