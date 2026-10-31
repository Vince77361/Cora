// 카드 사진 계획·생성 작업 경로. 로그인·같은 출처·화면 사용자 확인만 하고 나머지는 features/photo-planning 이 한다.
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { generateText } from '@/lib/cora/gateway';
import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { photoAction, photoState } from '@/features/photo-planning/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
const messages: Record<string, string> = {
  NOT_FOUND: '고객사·콘텐츠 또는 사진 작업을 찾을 수 없습니다.',
  CONFLICT: '다른 곳에서 수정되었습니다. 새로고침 후 확인해 주세요.',
  CALL_LIMIT: '하루 AI 호출 한도(10회)에 도달했습니다. 자동 재시도하지 않습니다.',
  IMAGE_DISABLED: '이미지 생성 설정을 확인하지 못해 호출하지 않았습니다.',
  IMAGE_BUDGET: '하루 이미지 호출·비용 예약 한도에 도달했습니다.',
  IMAGE_BUSY: '이 고객사의 사진 생성이 진행 중입니다.',
  STALE_IMAGE: '저장본·브랜드 규칙이 바뀌어 사진 결과를 적용하지 않았습니다.',
};
function fail(e: unknown) {
  const budget = moneyBudgetFailure(e);
  if (budget) return json({ error: budget.error }, budget.status);
  const m = e instanceof Error ? e.message : '사진 작업을 처리하지 못했습니다.';
  return json(
    { error: messages[m] ?? m },
    m === 'NOT_FOUND'
      ? 404
      : ['CONFLICT', 'STALE_IMAGE', 'IMAGE_BUSY'].includes(m)
        ? 409
        : ['IMAGE_BUDGET', 'CALL_LIMIT'].includes(m)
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
    return json(photoState(store(), u.id, req.nextUrl.searchParams.get('clientId') ?? ''));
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
    if (b?.actorId !== undefined && b.actorId !== u.id)
      return json({ error: '로그인 사용자가 바뀌었습니다. 다시 로그인해 주세요.' }, 409);
    // 오프라인·합성 검수 모드에서는 계획도 외부 호출 없이 합성 계획기로 만든다.
    const offline =
      process.env.CORA_GATEWAY === 'offline' || process.env.CORA_IMAGE_TEST_ONLY === '1';
    return json(
      await photoAction(store(), u.id, b, {
        planner: offline ? undefined : (owner, prompt) => generateText(owner, prompt, 'json'),
      })
    );
  } catch (e) {
    return fail(e);
  }
}
