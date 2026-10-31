// 크리에이터 연결 링크(로그인 없음): GET ?invite (브랜드·묶음 이름·연결 상태), POST {invite, action:'start'|'disconnect'}.
// 링크 토큰이 곧 권한이다. 토큰·계정 ID는 내보내지 않는다.
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import {
  creatorConnectInput,
  creatorDisconnect,
  creatorInviteQuery,
  creatorStart,
  inviteView,
} from '@/features/tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'none',
  input: creatorInviteQuery,
  handler: async ({ input }) => inviteView(store(), input.invite),
});
export const POST = defineRoute({
  auth: 'none',
  input: creatorConnectInput,
  mapError: legacyErrors(),
  handler: async ({ input }) => {
    if (input.action === 'start') return { url: creatorStart(store(), input.invite) };
    return {
      disconnected: creatorDisconnect(store(), input.invite),
      ...inviteView(store(), input.invite),
    };
  },
});
