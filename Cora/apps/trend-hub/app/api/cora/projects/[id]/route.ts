import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { user as sessionUser } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import {
  projectQuery,
  projectRead,
  projectRemove,
  projectSave,
} from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const logoLayoutErrors = (e: unknown) => {
  const m = e instanceof Error ? e.message : '';
  if (m === 'UNAUTHORIZED')
    return new ApiError('UNAUTHENTICATED', '현재 로그인으로 다시 확인해 주세요.', 401);
  if (m === 'NOT_FOUND') return new ApiError('NOT_FOUND', '작업을 찾을 수 없습니다.', 404);
  if (m === 'CONFLICT')
    return new ApiError(
      'CONFLICT',
      '저장 버전이나 내용이 바뀌었습니다. 저장본을 다시 확인해 주세요.',
      409
    );
  return new ApiError(
    'BAD_REQUEST',
    '로고 배치를 확인할 사용자·고객사·저장 버전과 전체 저장 내용 해시를 확인해 주세요.',
    400
  );
};
export const GET = defineRoute({
  auth: 'required',
  input: projectQuery,
  mapError: logoLayoutErrors,
  handler: async ({ input, user, params, req }) =>
    projectRead(
      store(),
      user.id,
      params.id,
      { ...input, keys: [...req.nextUrl.searchParams.keys()] },
      () => sessionUser(req)?.id === user.id
    ),
});
export const PUT = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: legacyErrors({
    UNAUTHORIZED: { status: 401, message: '현재 로그인으로 다시 확인해 주세요.' },
    CONFLICT: {
      status: 409,
      message: '다른 창에서 수정했습니다. 이 창의 JSON을 먼저 내려받고 저장본을 다시 열어 주세요.',
    },
  }),
  handler: async ({ input, user, params, req }) =>
    projectSave(store(), user.id, params.id, input, () => sessionUser(req)?.id === user.id),
});
export const DELETE = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: e =>
    new ApiError(
      'CONFLICT',
      e instanceof Error && e.message === 'CONFLICT'
        ? '다른 창에서 수정했습니다. 저장본을 다시 열어 주세요.'
        : '삭제 실패',
      409
    ),
  handler: async ({ input, user, params }) => projectRemove(store(), user.id, params.id, input),
});
