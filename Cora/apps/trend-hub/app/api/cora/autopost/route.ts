// 자동 게시: GET ?clientId (설정·연결 계정·실제 게시 조건·예약 목록·자동 준비 상태), POST {clientId, action:'save-settings'|'cancel'}.
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { scopedAction, scopedQuery } from '@/lib/schemas/common';
import { autopostAction, autopostState } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const missing = { status: 404, message: '찾을 수 없습니다.' };
const mapError = legacyErrors({ NOT_FOUND: missing, UNAUTHORIZED: missing });
export const GET = defineRoute({
  auth: 'required',
  input: scopedQuery,
  mapError,
  handler: async ({ input, user }) => autopostState(store(), user.id, input.clientId ?? ''),
});
export const POST = defineRoute({
  auth: 'required',
  input: scopedAction,
  mapError,
  handler: async ({ input: b, user }) => autopostAction(store(), user.id, b.clientId ?? '', b),
});
