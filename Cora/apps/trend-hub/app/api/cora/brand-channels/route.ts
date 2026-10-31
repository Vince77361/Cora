// 브랜드 계정 목록: GET ?clientId, POST {clientId, action:'add'|'remove'}.
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import {
  brandChannelsAction,
  brandChannelsInput,
  brandChannelsQuery,
  brandChannelsState,
} from '@/features/brands/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const mapError = legacyErrors({
  NOT_FOUND: { status: 404, message: '브랜드를 찾을 수 없습니다.' },
  UNAUTHORIZED: { status: 404, message: '브랜드를 찾을 수 없습니다.' },
});
export const GET = defineRoute({
  auth: 'required',
  input: brandChannelsQuery,
  mapError,
  handler: async ({ input, user }) => brandChannelsState(store(), user.id, input.clientId ?? ''),
});
export const POST = defineRoute({
  auth: 'required',
  input: brandChannelsInput,
  mapError,
  handler: async ({ input, user }) =>
    brandChannelsAction(store(), user.id, input.clientId ?? '', input),
});
