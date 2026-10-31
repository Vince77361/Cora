import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { limitNoticeFor } from '@/lib/cora/limit-notice';
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { generateText } from '@/lib/cora/gateway';
import {
  generationPreview,
  preparationAction,
  preparationState,
  prepareBatch,
  revisePrepared,
} from '@/lib/cora/preparation-service';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
function fail(e: unknown) {
  const budget = moneyBudgetFailure(e);
  if (budget) return json({ error: budget.error }, budget.status);
  if (e instanceof Error) {
    const notice = limitNoticeFor(e.message);
    if (notice) return json(notice, 409);
  }
  const m = e instanceof Error ? e.message : '제작 요청을 처리하지 못했습니다.';
  const messages: Record<string, string> = {
    AI_OUTPUT_FORMAT:
      'AI 응답 형식 또는 선택 기획의 문안 길이·카드 중복 조건이 맞지 않아 저장하지 않았습니다. 기존 초안과 피드백은 유지하며 자동 재시도하지 않습니다.',
    NOT_FOUND: '고객사 또는 콘텐츠를 찾을 수 없습니다.',
    CONFLICT: '다른 곳에서 수정되었습니다. 새로고침 후 확인해 주세요.',
    CALL_LIMIT: '설정한 하루 호출 한도에 도달했습니다. 고급 모델로 전환하거나 재시도하지 않습니다.',
    BACKLOG_LIMIT: '결과함의 재고 한도입니다. 기존 콘텐츠를 선택·정리하거나 한도를 바꿔 주세요.',
    BUSY: '이 고객사의 생성이 진행 중입니다. 결과함을 새로고침해 주세요.',
    STALE_CONTEXT:
      '생성 중 설정·브랜드 기억 또는 이 콘텐츠의 피드백이 바뀌었습니다. 응답을 적용하지 않았습니다.',
    RUN_STOPPED:
      '소유자가 결과 반영을 중지했습니다. 늦은 응답은 적용하지 않습니다. 공급사 처리·과금은 실행 기록에서 별도로 확인하세요.',
    RUN_EXPIRED: '응답 확인 기한이 지나 적용하지 않았습니다.',
    AUTOMATIC_OFF: '자동 제작이 중지되어 있습니다.',
  };
  return json(
    { error: messages[m] ?? m },
    m === 'NOT_FOUND'
      ? 404
      : ['CONFLICT', 'BUSY', 'STALE_CONTEXT', 'RUN_EXPIRED', 'RUN_STOPPED'].includes(m)
        ? 409
        : ['CALL_LIMIT', 'BACKLOG_LIMIT'].includes(m)
          ? 429
          : 400
  );
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const expected = req.nextUrl.searchParams.get('actorId');
  if (expected && expected !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다. 다시 로그인해 주세요.' }, 409);
  try {
    const q = req.nextUrl.searchParams;
    if (q.get('preview') === '1') {
      const id = q.get('campaignId'),
        version = Number(q.get('campaignVersion'));
      return json(
        generationPreview(store(), u.id, q.get('clientId') ?? '', id ? { id, version } : undefined)
      );
    }
    return json(
      preparationState(
        store(),
        u.id,
        req.nextUrl.searchParams.get('clientId') ?? '',
        undefined,
        req.nextUrl.searchParams.get('itemId') ?? undefined
      )
    );
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    if (b.actorId !== undefined && b.actorId !== u.id)
      return json({ error: '로그인 사용자가 바뀌었습니다. 다시 로그인해 주세요.' }, 409);
    if (!b || typeof b.clientId !== 'string') throw new Error('고객사를 선택해 주세요.');
    const s = store(),
      deps = { generate: (owner: string, prompt: string) => generateText(owner, prompt, 'json') };
    if (b.action === 'generate')
      return json(
        await prepareBatch(
          s,
          u.id,
          b.clientId,
          b.requestKey,
          deps,
          false,
          b.campaign === undefined ? undefined : b.campaign
        )
      );
    if (b.action === 'revise') return json(await revisePrepared(s, u.id, b.clientId, b, deps));
    return json(preparationAction(s, u.id, b));
  } catch (e) {
    return fail(e);
  }
}
