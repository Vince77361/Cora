import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import {
  contentFeedbackDeactivateInput,
  contentFeedbackHistory,
  contentFeedbackQuery,
  deactivateContentFeedback,
} from '@/features/planning/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const unknownFailure = '피드백 요청을 처리하지 못했습니다. 기존 기록은 보존합니다.';
const mapError = legacyErrors(
  {
    NOT_FOUND: { status: 404, message: '콘텐츠 또는 피드백을 찾을 수 없습니다.' },
    CONFLICT: {
      status: 409,
      message: '콘텐츠나 피드백이 바뀌었습니다. 이력을 다시 확인해 주세요.',
    },
    OWNER_REQUIRED: {
      status: 403,
      message: '이 의견의 작성자 또는 브랜드 소유자만 해제할 수 있습니다.',
    },
  },
  unknownFailure
);
export const GET = defineRoute({
  auth: 'required',
  input: contentFeedbackQuery,
  mapError,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    return contentFeedbackHistory(store(), user.id, input.clientId ?? '', input.projectId ?? '');
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: contentFeedbackDeactivateInput,
  mapError,
  handler: async ({ input, user }) => {
    assertSameActor(input.actorId, user);
    return deactivateContentFeedback(store(), user.id, input);
  },
});
