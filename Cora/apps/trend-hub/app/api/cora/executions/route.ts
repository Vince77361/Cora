import { stopWorkflow } from '@/lib/cora/workflow-stop';
import { campaignFollowup, startCampaignFollowup } from '@/lib/cora/campaign-followup';
import { NextRequest, NextResponse } from 'next/server';
import { user, json, body, sameOrigin } from '@/lib/cora/http';
import { executionFollowup, startExecutionFollowup } from '@/lib/cora/execution-followup';
import { generateText } from '@/lib/cora/gateway';
import { stopExecution } from '@/lib/cora/execution-stop';
import { store } from '@/lib/cora/store';
import { executionHistory } from '@/lib/cora/executions';
import { executionDetail } from '@/lib/cora/execution-detail';
import { workflowHistory } from '@/lib/cora/workflow-history';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  if (req.nextUrl.searchParams.get('actorId') !== u.id)
    return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    const params = req.nextUrl.searchParams;
    const workflow = params.get('view') === 'workflow';
    if (workflow && (params.has('id') || params.has('detail') || params.has('q')))
      return json({ error: '통합 작업 기록의 종류·상태·이전 페이지 조건을 확인해 주세요.' }, 400);
    const detailed = params.get('detail') === '1';
    const proposal = params.get('view') === 'proposal-followup';
    if (proposal && ['detail', 'q', 'before', 'kind', 'state'].some(k => params.has(k)))
      return json({ error: '별도 기획 요청의 자료·후보 수 조건을 확인해 주세요.' }, 400);
    const v = proposal
      ? campaignFollowup(store(), u.id, params.get('clientId') ?? '', params.get('id') ?? '', {
          count: params.has('count') ? Number(params.get('count')) : undefined,
          sourceIds: params.has('sourceId') ? params.getAll('sourceId') : undefined,
        })
      : workflow
        ? workflowHistory(store(), u.id, params.get('clientId') ?? '', {
            before: params.get('before') ?? undefined,
            state: params.get('state') ?? undefined,
            kind: params.get('kind') ?? undefined,
          })
        : params.get('view') === 'followup'
          ? executionFollowup(store(), u.id, params.get('clientId') ?? '', params.get('id') ?? '')
          : detailed
            ? executionDetail(store(), u.id, params.get('clientId') ?? '', params.get('id') ?? '')
            : executionHistory(store(), u.id, params.get('clientId') ?? '', {
                before: params.get('before') ?? undefined,
                state: params.get('state') ?? undefined,
                id: params.get('id') ?? undefined,
                kind: params.get('kind') ?? undefined,
                q: params.get('q') ?? undefined,
              });
    if (params.get('download') === '1')
      return new NextResponse(
        JSON.stringify(
          {
            format: proposal
              ? 'cora-campaign-followup-preview-v1'
              : workflow
                ? 'cora-workflow-history-v1'
                : params.get('view') === 'followup'
                  ? 'cora-execution-followup-preview-v1'
                  : detailed
                    ? 'cora-execution-detail-v1'
                    : 'cora-production-executions-v1',
            ...v,
          },
          null,
          2
        ),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="cora-executions.json"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    return json(v);
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    return json(
      {
        error:
          m === 'NOT_FOUND'
            ? '고객사 또는 실행을 찾을 수 없습니다.'
            : m === 'OWNER_REQUIRED'
              ? '고객사 소유자만 별도 기획·제작을 요청할 수 있습니다.'
              : m === 'FOLLOWUP_UNAVAILABLE'
                ? '현재 지원하는 확정 실패 기록만 별도 요청을 준비할 수 있습니다.'
                : m === 'FOLLOWUP_INVALID'
                  ? '기획 후보 수는 1–3개, 사용할 자료는 현재 확정 자료 중 1–5개를 선택하세요.'
                  : m === 'STALE_CONTEXT'
                    ? '현재 브랜드 규칙에 맞는 브리프를 다시 확정하고 조건을 확인하세요.'
                    : '현재 브리프·기획 또는 검색 조건을 확인해 주세요.',
      },
      m === 'NOT_FOUND' ? 404 : m === 'OWNER_REQUIRED' ? 403 : 400
    );
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    if (b?.actorId !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
    return json(
      b.action === 'proposal-followup'
        ? await startCampaignFollowup(store(), u.id, b, (owner, prompt) =>
            generateText(owner, prompt, 'json')
          )
        : b.action === 'followup'
          ? await startExecutionFollowup(store(), u.id, b, {
              generate: (owner, prompt) => generateText(owner, prompt, 'json'),
            })
          : b.kind !== undefined
            ? stopWorkflow(store(), u.id, b)
            : stopExecution(store(), u.id, b)
    );
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    const messages: Record<string, string> = {
      NOT_FOUND: '고객사 또는 실행을 찾을 수 없습니다.',
      OWNER_REQUIRED: '고객사 소유자만 이 작업을 요청할 수 있습니다.',
      FOLLOWUP_UNAVAILABLE:
        '이 기록은 별도 요청으로 처리할 수 없습니다. 현재 기획·기존 결과·공급사 응답을 먼저 확인하세요.',
      FOLLOWUP_INVALID: '현재 자료·후보 수·기획과 별도 호출 동의를 확인해 주세요.',
      STALE_CONTEXT:
        '확인 후 브랜드·기획·브리프·설정 또는 기억이 바뀌었습니다. 조건을 다시 확인하세요.',
      CALL_LIMIT: '현재 호출 예약 한도에 도달했습니다.',
      BUSY: '현재 고객사에서 생성 중입니다.',
      BACKLOG_LIMIT: '결과함 재고를 먼저 정리하세요.',
      AI_OUTPUT_FORMAT:
        '응답 형식·카드/장면 구성·선택 기획 문안 길이/중복 또는 필수 원문 인용이 맞지 않아 저장하지 않았습니다. 자동 재시도하지 않습니다.',
      RUN_STOPPED: '결과 반영이 중지되었습니다. 공급사 처리·과금은 별도로 확인하세요.',
      CONFLICT: '이미 처리 상태가 바뀌었습니다. 실행 상태를 새로고침하세요.',
    };
    return json(
      {
        error:
          messages[m] ??
          '요청이 완료되지 않았습니다. 기존 기록은 유지하며 자동 재시도하지 않습니다.',
      },
      m === 'NOT_FOUND'
        ? 404
        : m === 'OWNER_REQUIRED'
          ? 403
          : ['CONFLICT', 'STALE_CONTEXT', 'BUSY', 'RUN_STOPPED'].includes(m)
            ? 409
            : ['CALL_LIMIT', 'BACKLOG_LIMIT'].includes(m)
              ? 429
              : 400
    );
  }
}
