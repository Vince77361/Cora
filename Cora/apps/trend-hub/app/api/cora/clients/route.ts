import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { clientQuery, clientSaveInput } from '@/features/brands/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  input: clientQuery,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    const s = store();
    if (input.id) {
      const id = input.id;
      try {
        return s.withClientAccess(user.id, id, owner => ({
          client: s.clients.get(owner, id),
          history: s.clients.history(owner, id),
          rules: s.clients.rules(owner, id),
        }));
      } catch {
        throw new ApiError('NOT_FOUND', '고객사를 찾을 수 없습니다.', 404);
      }
    }
    return { workspaceId: s.clients.workspace(user.id), clients: s.accessibleClients(user.id) };
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: clientSaveInput,
  mapError: legacyErrors({
    NOT_FOUND: { status: 404, message: '고객사를 찾을 수 없습니다.' },
    CONFLICT: { status: 409, message: '다른 곳에서 수정한 고객사입니다. 새로고침해 주세요.' },
  }),
  handler: async ({ input: b, user }) => {
    assertSameActor(b.actorId as string | undefined, user);
    return {
      client: store().clients.save(
        user.id,
        b as never,
        typeof b.id === 'string' ? b.id : undefined,
        b.version as number | undefined
      ),
    };
  },
});
