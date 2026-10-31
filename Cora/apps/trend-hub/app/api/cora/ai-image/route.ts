// AI로 사진 만들기(카드·영상 장면): GET 상태(켜짐·무료 합성·하루 남은 장수), POST 사진 1장.
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { quickImage, quickImageState } from '@/features/photo-planning/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  return json(quickImageState(store(), u.id));
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    return json(await quickImage(store(), u.id, b));
  } catch (e) {
    const budget = moneyBudgetFailure(e);
    if (budget) return json({ error: budget.error }, budget.status);
    const m = e instanceof Error ? e.message : '사진을 만들지 못했습니다.';
    return json(
      {
        error:
          m === 'CALL_LIMIT'
            ? '오늘 AI 호출 한도에 닿았어요. 내일 다시 만들 수 있어요.'
            : m === 'NOT_FOUND'
              ? '고객사를 찾을 수 없습니다.'
              : m,
      },
      m === 'NOT_FOUND' ? 404 : 400
    );
  }
}
