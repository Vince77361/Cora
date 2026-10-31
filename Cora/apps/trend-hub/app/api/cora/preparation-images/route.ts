// 카드 사진 계획·생성 작업 경로. 로그인·같은 출처·화면 사용자 확인만 하고 나머지는 features/photo-planning 이 한다.
import { store } from '@/lib/db/store';
import { generateText } from '@/lib/ai/gateway';
import { aiErrors } from '@/lib/http/ai-errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { photoAction, photoInput, photoQuery, photoState } from '@/features/photo-planning/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
const mapError = aiErrors({
  NOT_FOUND: { status: 404, message: '고객사·콘텐츠 또는 사진 작업을 찾을 수 없습니다.' },
  CONFLICT: { status: 409, message: '다른 곳에서 수정되었습니다. 새로고침 후 확인해 주세요.' },
  CALL_LIMIT: {
    status: 429,
    message: '하루 AI 호출 한도(10회)에 도달했습니다. 자동 재시도하지 않습니다.',
  },
  IMAGE_DISABLED: { status: 400, message: '이미지 생성 설정을 확인하지 못해 호출하지 않았습니다.' },
  IMAGE_BUDGET: { status: 429, message: '하루 이미지 호출·비용 예약 한도에 도달했습니다.' },
  IMAGE_BUSY: { status: 409, message: '이 고객사의 사진 생성이 진행 중입니다.' },
  STALE_IMAGE: {
    status: 409,
    message: '저장본·브랜드 규칙이 바뀌어 사진 결과를 적용하지 않았습니다.',
  },
});
export const GET = defineRoute({
  auth: 'required',
  input: photoQuery,
  mapError,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    return photoState(store(), user.id, input.clientId ?? '');
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: photoInput,
  mapError,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId as string | undefined, user);
    // 오프라인·합성 검수 모드에서는 계획도 외부 호출 없이 합성 계획기로 만든다.
    const offline =
      process.env.CORA_GATEWAY === 'offline' || process.env.CORA_IMAGE_TEST_ONLY === '1';
    return photoAction(store(), user.id, input as never, {
      planner: offline ? undefined : (owner, prompt) => generateText(owner, prompt, 'json'),
    });
  },
});
