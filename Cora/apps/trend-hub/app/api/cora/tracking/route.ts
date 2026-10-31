// 인플루언서 성과 추적: GET ?clientId (묶음·게시물·추이·합계·연결), POST {clientId, action:'create-group'|'add-post'|'remove-post'|'refresh'|'create-invite'|'remove-connection'}.
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { scopedAction, scopedQuery } from '@/lib/schemas/common';
import { refreshPost, trackingAction, trackingState } from '@/features/tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const missing = { status: 404, message: '찾을 수 없습니다.' };
const mapError = legacyErrors({ NOT_FOUND: missing, UNAUTHORIZED: missing });
export const GET = defineRoute({
  auth: 'required',
  input: scopedQuery,
  mapError,
  handler: async ({ input, user }) => trackingState(store(), user.id, input.clientId ?? ''),
});
export const POST = defineRoute({
  auth: 'required',
  input: scopedAction,
  mapError,
  handler: async ({ input: b, user }) => {
    const client = b.clientId ?? '';
    if (b.action === 'refresh') {
      await refreshPost(store(), user.id, client, b.postId ?? '');
      return trackingState(store(), user.id, client);
    }
    return trackingAction(store(), user.id, client, b);
  },
});
