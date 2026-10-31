import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { assertSameActor, created, defineRoute } from '@/lib/http/route';
import { reviewsAct, reviewsInput, reviewsQuery, reviewsRead } from '@/features/library/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  input: reviewsQuery,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    return reviewsRead(store(), user, input);
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: reviewsInput,
  mapError: legacyErrors({
    NOT_FOUND: { status: 404, message: '검토 요청 또는 작업을 찾을 수 없습니다.' },
    CONFLICT: {
      status: 409,
      message: '저장 버전이나 검토 상태가 변경됐습니다. 새로 불러와 주세요.',
    },
  }),
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId as string | undefined, user);
    const r = reviewsAct(store(), user, input);
    return r.created ? created(r.data) : r.data;
  },
});
