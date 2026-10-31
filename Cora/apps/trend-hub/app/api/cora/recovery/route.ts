import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { DraftRecovery, recoveryInput, recoveryQuery } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const service = () => store().module('recovery', db => new DraftRecovery(db));
const reopen = '로그인 사용자가 바뀌었습니다. 다시 열어 주세요.';
export const GET = defineRoute({
  auth: 'required',
  input: recoveryQuery,
  handler: async ({ input, user }) => {
    if (input.actorId && input.actorId !== user.id) throw new ApiError('CONFLICT', reopen, 409);
    try {
      return input.id
        ? { draft: service().get(user.id, input.id) }
        : { drafts: service().list(user.id) };
    } catch {
      throw new ApiError('NOT_FOUND', '초안을 찾을 수 없거나 권한이 없습니다.', 404);
    }
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: recoveryInput,
  mapError: legacyErrors({
    NOT_FOUND: { status: 404, message: '초안을 찾을 수 없거나 권한이 없습니다.' },
    CONFLICT: {
      status: 409,
      message: '다른 창에서 초안이 바뀌었습니다. 복구함을 다시 확인해 주세요.',
    },
  }),
  handler: async ({ input: b, user }) => {
    // 이전 브라우저 로그인에서 대기 중이던 요청이 새 계정에 쓰이지 않게 한다.
    if (b.actorId !== user.id) throw new ApiError('CONFLICT', reopen, 409);
    if (b.action === 'put')
      return {
        draft: service().put(user.id, b.id as string, b.version as number, b.payload as never),
      };
    return { cleared: service().clear(user.id, b.id as string, b.version as number) };
  },
});
