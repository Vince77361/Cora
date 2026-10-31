import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import {
  listRevisions,
  restoreRevision,
  revisionsInput,
  revisionsQuery,
} from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const notFound = '작업 또는 버전을 찾을 수 없습니다.';
export const GET = defineRoute({
  auth: 'required',
  input: revisionsQuery,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    try {
      return { revisions: listRevisions(store(), user.id, input.projectId ?? '') };
    } catch {
      throw new ApiError('NOT_FOUND', notFound, 404);
    }
  },
});
/** Restore returns the old body as an unsaved draft; saving it as a new version is the client's next PUT. */
export const POST = defineRoute({
  auth: 'required',
  input: revisionsInput,
  mapError: legacyErrors({
    NOT_FOUND: { status: 404, message: notFound },
    CONFLICT: { status: 409, message: '다른 창에서 수정했습니다. 저장본을 다시 열어 주세요.' },
  }),
  handler: async ({ input: b, user }) => {
    assertSameActor(b.actorId, user);
    return restoreRevision(
      store(),
      user.id,
      String(b.projectId ?? ''),
      b.version as number,
      b.currentVersion as number
    );
  },
});
