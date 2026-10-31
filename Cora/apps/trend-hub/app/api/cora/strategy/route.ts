import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { previewInstagramSnapshot, acceptInstagramSnapshot } from '@/lib/cora/instagram-snapshot';
import { igQuotaModule, igQuotaMessage } from '@/lib/cora/ig-quota';
import { previewStrategySource } from '@/lib/cora/strategy-source';
import {
  brandReviewState,
  brandReviewAction,
  proposeBrandReview,
  manualBrandMemory,
  manualBrandProfile,
} from '@/lib/cora/brand-review';
import { strategyChatState, strategyChatAction, converseStrategy } from '@/lib/cora/strategy-chat';
import { NextResponse } from 'next/server';
import { strategyRecovery } from '@/lib/cora/strategy-recovery';
import {
  strategyExport,
  strategyReportHtml,
  diagnosisReportVersion,
} from '@/lib/cora/strategy-report';
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { generateText } from '@/lib/cora/gateway';
import { strategyState, strategyAction, proposeStrategy } from '@/lib/cora/strategy';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
function fail(e: unknown) {
  const budget = moneyBudgetFailure(e);
  if (budget) return json({ error: budget.error }, budget.status);
  if (e instanceof Error && e.message === 'IG_QUOTA')
    return json({ error: igQuotaMessage(igQuotaModule(store()).usage('', Date.now())) }, 429);
  const m = e instanceof Error ? e.message : '요청 실패';
  return json(
    {
      error:
        m === 'NOT_FOUND'
          ? '고객사를 찾을 수 없습니다.'
          : m === 'CONFLICT'
            ? '다른 곳에서 수정되었습니다. 입력을 보존하고 최신 버전을 확인해 주세요.'
            : m === 'RUN_STOPPED'
              ? '결과 반영을 중지했습니다. 늦은 응답은 저장하지 않습니다. 공급사 처리·과금은 별도로 확인하세요.'
              : m === 'STALE_CONTEXT'
                ? '생성 중 운영 방향이나 권한이 바뀌어 제안을 적용하지 않았습니다.'
                : m,
    },
    m === 'NOT_FOUND' ? 404 : ['CONFLICT', 'STALE_CONTEXT', 'RUN_STOPPED'].includes(m) ? 409 : 400
  );
}
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    const client = req.nextUrl.searchParams.get('clientId') ?? '',
      kind = req.nextUrl.searchParams.get('export');
    if (kind === 'brand-review')
      return new NextResponse(
        JSON.stringify(
          {
            kind: 'cora-brand-review-v1',
            clientId: client,
            ...brandReviewState(store(), u.id, client, true),
          },
          null,
          2
        ),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="cora-brand-review.json"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    if (req.nextUrl.searchParams.get('brandReview') === '1')
      return json(brandReviewState(store(), u.id, client));
    if (kind === 'conversation')
      return new NextResponse(
        JSON.stringify(
          {
            kind: 'cora-concept-conversation-v1',
            clientId: client,
            ...strategyChatState(store(), u.id, client, true),
          },
          null,
          2
        ),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="cora-concept-conversation.json"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    if (req.nextUrl.searchParams.get('conversation') === '1')
      return json(strategyChatState(store(), u.id, client));
    if (kind) {
      const x = strategyExport(
        store(),
        u.id,
        client,
        kind,
        req.nextUrl.searchParams.get('briefId') ?? undefined,
        kind === 'diagnosis' ? (req.nextUrl.searchParams.get('format') ?? undefined) : undefined,
        kind === 'diagnosis' ? diagnosisReportVersion(req.nextUrl.searchParams) : undefined
      );
      return new NextResponse(JSON.stringify(x.data, null, 2), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${x.filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    if (req.nextUrl.searchParams.get('report') === 'diagnosis')
      return new NextResponse(
        strategyReportHtml(
          store(),
          u.id,
          client,
          req.nextUrl.searchParams.get('format') ?? undefined,
          diagnosisReportVersion(req.nextUrl.searchParams)
        ),
        {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'Content-Security-Policy':
              "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    if (req.nextUrl.searchParams.get('checkpoint') === '1')
      return json(strategyRecovery(store(), u.id, client));
    return json(
      strategyState(store(), u.id, client, req.nextUrl.searchParams.get('format') ?? undefined)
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
    if (b.actorId !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
    if (typeof b.clientId !== 'string') throw new Error('고객사를 선택해 주세요.');
    return json(
      b.action === 'instagram-quota'
        ? { quota: igQuotaModule(store()).usage(u.id, Date.now()) }
        : b.action === 'instagram-preview'
          ? await previewInstagramSnapshot(store(), u.id, b.clientId, b)
          : b.action === 'instagram-accept'
            ? acceptInstagramSnapshot(store(), u.id, b.clientId, b)
            : b.action === 'brand-from-knowledge'
              ? manualBrandProfile(store(), u.id, b.clientId, b)
              : b.action === 'brand-from-dialogue'
                ? manualBrandMemory(store(), u.id, b.clientId, b)
                : b.action === 'source-preview'
                  ? await previewStrategySource(store(), u.id, b.clientId, b)
                  : b.action === 'brand-propose'
                    ? await proposeBrandReview(store(), u.id, b.clientId, b, (owner, prompt) =>
                        generateText(owner, prompt, 'json')
                      )
                    : ['brand-apply', 'brand-dismiss'].includes(String(b.action))
                      ? brandReviewAction(store(), u.id, b.clientId, b)
                      : b.action === 'chat'
                        ? await converseStrategy(store(), u.id, b.clientId, b, (owner, prompt) =>
                            generateText(owner, prompt, 'json')
                          )
                        : ['chat-apply', 'chat-dismiss'].includes(String(b.action))
                          ? strategyChatAction(store(), u.id, b.clientId, b)
                          : b.action === 'checkpoint'
                            ? strategyRecovery(store(), u.id, b.clientId, b)
                            : b.action === 'propose'
                              ? await proposeStrategy(
                                  store(),
                                  u.id,
                                  b.clientId,
                                  b,
                                  (owner, prompt) => generateText(owner, prompt, 'json')
                                )
                              : strategyAction(store(), u.id, b.clientId, b)
    );
  } catch (e) {
    return fail(e);
  }
}
