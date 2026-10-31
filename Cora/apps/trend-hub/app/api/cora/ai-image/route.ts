// AI로 사진 만들기(카드·영상 장면): GET 상태(켜짐·무료 합성·하루 남은 장수), POST 사진 1장.
import { store } from '@/lib/db/store';
import { aiErrors } from '@/lib/http/ai-errors';
import { defineRoute } from '@/lib/http/route';
import { quickImage, quickImageInput, quickImageState } from '@/features/photo-planning/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => quickImageState(store(), user.id),
});
export const POST = defineRoute({
  auth: 'required',
  input: quickImageInput,
  mapError: aiErrors({
    CALL_LIMIT: { status: 400, message: '오늘 AI 호출 한도에 닿았어요. 내일 다시 만들 수 있어요.' },
    NOT_FOUND: { status: 404, message: '고객사를 찾을 수 없습니다.' },
  }),
  handler: async ({ input, user }) => quickImage(store(), user.id, input),
});
