import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { NextRequest, NextResponse } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import {
  campaignAction,
  campaignState,
  campaignExport,
  proposeCampaign,
} from '@/lib/cora/campaign';
import { generateText } from '@/lib/cora/gateway';
import { campaignRecovery } from '@/lib/cora/campaign-recovery';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
function fail(e: unknown, checkpoint = false) {
  const budget = moneyBudgetFailure(e);
  if (budget) return json({ error: budget.error }, budget.status);
  const m = e instanceof Error ? e.message : '기획을 처리하지 못했습니다.';
  const labels: Record<string, string> = {
    NOT_FOUND: '고객사 또는 기획을 찾을 수 없습니다.',
    CONFLICT: checkpoint
      ? '다른 탭에서 기획 서버 사본이 바뀌었습니다. 기획 서버 사본 확인 버튼으로 최신 사본을 확인하세요. 현재 입력은 유지합니다.'
      : '저장 버전이 바뀌었습니다. 저장본을 새로고침해 주세요.',
    STALE_CONTEXT:
      '운영 브리프·브랜드 규칙·설정·브랜드 기억 또는 선택한 콘텐츠 피드백/현재 버전이 바뀌었습니다. 현재 조건을 새로고침하고 필요한 방향을 다시 확인해 주세요.',
    AI_OUTPUT_FORMAT:
      'AI 응답의 형식·카드/장면 구성 또는 필수 원문 인용이 맞지 않아 저장하지 않았습니다. 기존 기획은 유지하며 자동 재호출하지 않습니다.',
    CALL_LIMIT: '기획·제작의 하루 호출 한도에 도달했습니다.',
    BUSY: '이 고객사의 생성이 진행 중입니다.',
    RUN_STOPPED:
      '소유자가 결과 반영을 중지했습니다. 늦은 응답은 적용하지 않습니다. 공급사 처리·과금은 실행 기록에서 별도로 확인하세요.',
    RUN_EXPIRED: '응답 확인 기한이 지나 저장하지 않았습니다.',
  };
  return json(
    { error: labels[m] ?? m },
    m === 'NOT_FOUND'
      ? 404
      : m === 'CALL_LIMIT'
        ? 429
        : ['CONFLICT', 'STALE_CONTEXT', 'BUSY', 'RUN_EXPIRED', 'RUN_STOPPED'].includes(m)
          ? 409
          : 400
  );
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    if (req.nextUrl.searchParams.get('recovery') === '1')
      return json(campaignRecovery(store(), u.id, req.nextUrl.searchParams.get('clientId') ?? ''));
    const raw = req.nextUrl.searchParams.get('version');
    if (raw !== null && (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))))
      throw new Error('기획 버전을 확인해 주세요.');
    if (req.nextUrl.searchParams.get('download') === '1') {
      const id = req.nextUrl.searchParams.get('history');
      if (!id || !raw) throw new Error('내보낼 기획과 버전을 선택해 주세요.');
      const v = campaignExport(
        store(),
        u.id,
        req.nextUrl.searchParams.get('clientId') ?? '',
        id,
        Number(raw)
      );
      return new NextResponse(JSON.stringify(v, null, 2), {
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="cora-content-plan-${v.request.id}-v${v.request.version}.json"`,
        },
      });
    }
    return json(
      campaignState(
        store(),
        u.id,
        req.nextUrl.searchParams.get('clientId') ?? '',
        req.nextUrl.searchParams.get('history') ?? undefined,
        raw === null ? undefined : Number(raw)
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
  let checkpoint = false;
  try {
    const b = await body(req);
    if (!b || b.actorId !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
    if (typeof b.clientId !== 'string') throw new Error('고객사를 선택해 주세요.');
    if (b.action === 'checkpoint') {
      checkpoint = true;
      return json(campaignRecovery(store(), u.id, b.clientId, b));
    }
    if (b.action === 'propose')
      return json(
        await proposeCampaign(store(), u.id, b.clientId, b, (owner, prompt) =>
          generateText(owner, prompt, 'json')
        )
      );
    return json(campaignAction(store(), u.id, b.clientId, b));
  } catch (e) {
    return fail(e, checkpoint);
  }
}
