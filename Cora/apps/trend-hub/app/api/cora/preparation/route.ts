import { store } from '@/lib/db/store';
import { generateText } from '@/lib/ai/gateway';
import { aiErrors } from '@/lib/http/ai-errors';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import {
  generationPreview,
  preparationAction,
  preparationInput,
  preparationQuery,
  preparationState,
  prepareBatch,
  revisePrepared,
} from '@/features/planning/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
const mapError = aiErrors({
  AI_OUTPUT_FORMAT: {
    status: 400,
    message:
      'AI 응답 형식 또는 선택 기획의 문안 길이·카드 중복 조건이 맞지 않아 저장하지 않았습니다. 기존 초안과 피드백은 유지하며 자동 재시도하지 않습니다.',
  },
  NOT_FOUND: { status: 404, message: '고객사 또는 콘텐츠를 찾을 수 없습니다.' },
  CONFLICT: { status: 409, message: '다른 곳에서 수정되었습니다. 새로고침 후 확인해 주세요.' },
  CALL_LIMIT: {
    status: 429,
    message: '설정한 하루 호출 한도에 도달했습니다. 고급 모델로 전환하거나 재시도하지 않습니다.',
  },
  BACKLOG_LIMIT: {
    status: 429,
    message: '결과함의 재고 한도입니다. 기존 콘텐츠를 선택·정리하거나 한도를 바꿔 주세요.',
  },
  BUSY: { status: 409, message: '이 고객사의 생성이 진행 중입니다. 결과함을 새로고침해 주세요.' },
  STALE_CONTEXT: {
    status: 409,
    message:
      '생성 중 설정·브랜드 기억 또는 이 콘텐츠의 피드백이 바뀌었습니다. 응답을 적용하지 않았습니다.',
  },
  RUN_STOPPED: {
    status: 409,
    message:
      '소유자가 결과 반영을 중지했습니다. 늦은 응답은 적용하지 않습니다. 공급사 처리·과금은 실행 기록에서 별도로 확인하세요.',
  },
  RUN_EXPIRED: { status: 409, message: '응답 확인 기한이 지나 적용하지 않았습니다.' },
  AUTOMATIC_OFF: { status: 400, message: '자동 제작이 중지되어 있습니다.' },
});
export const GET = defineRoute({
  auth: 'required',
  input: preparationQuery,
  mapError,
  handler: async ({ input: q, user }) => {
    assertSameActor(q.actorId, user);
    if (q.preview === '1')
      return generationPreview(
        store(),
        user.id,
        q.clientId ?? '',
        q.campaignId ? { id: q.campaignId, version: Number(q.campaignVersion) } : undefined
      );
    return preparationState(store(), user.id, q.clientId ?? '', undefined, q.itemId);
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: preparationInput,
  mapError,
  handler: async ({ input: b, user }) => {
    assertSameActor(b.actorId as string | undefined, user);
    const s = store(),
      deps = {
        generate: (owner: string, prompt: string) =>
          generateText(owner, prompt, 'json', { fresh: true }),
      };
    if (b.action === 'generate')
      return prepareBatch(
        s,
        user.id,
        b.clientId,
        b.requestKey as never,
        deps,
        false,
        b.campaign === undefined ? undefined : (b.campaign as never)
      );
    if (b.action === 'revise') return revisePrepared(s, user.id, b.clientId, b as never, deps);
    return preparationAction(s, user.id, b as never);
  },
});
