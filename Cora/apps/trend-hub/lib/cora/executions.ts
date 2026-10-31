import type { CoraStore } from './store';
import { campaignModule } from './campaign';
import { preparationModules } from './preparation-service';
import type { PreparationRun } from './preparation';
import { operationSnapshot } from './operations-status';
const states = ['running', 'succeeded', 'failed', 'unknown'] as const;
const numeric = (v: unknown) => (Number.isSafeInteger(v) && Number(v) > 0 ? Number(v) : null);
const identifier = (v: unknown) =>
  typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(v) ? v : null;
export function executionStatus(r: Pick<PreparationRun, 'state' | 'error'>) {
  if (r.state === 'succeeded')
    return {
      label: '결과 저장',
      next: '결과는 AI 초안입니다. 내용·사실·브랜드 적합성을 검토한 뒤 선택하세요.',
    };
  if (r.state === 'running')
    return {
      label: '처리 중',
      next: '상태를 새로고침하세요. 새로고침은 생성 요청을 보내지 않습니다.',
    };
  if (r.state === 'unknown' && r.error === 'USER_STOPPED')
    return {
      label: '결과 반영 중지 · 과금 확인 필요',
      next: '소유자가 이 요청의 결과 반영을 중지했습니다. 늦게 도착한 응답은 콘텐츠·기획·기억에 적용하지 않습니다. 공급사 처리 취소·환불은 확인되지 않았으며 호출 예약은 유지합니다. 자동 제작은 일시중지했습니다.',
    };
  if (r.state === 'unknown')
    return {
      label: '응답 확인 필요',
      next: '응답 여부와 과금 여부를 확인할 수 없어 자동 재시도하지 않습니다. 기존 결과부터 확인하고 새 요청 여부를 직접 결정하세요.',
    };
  const guide =
    r.error === 'AI_OUTPUT_FORMAT'
      ? 'AI 응답 형식이 맞지 않아 저장하지 않았습니다.'
      : r.error === 'STALE_CONTEXT'
        ? '실행 중 기획·브리프·브랜드 또는 설정이 바뀌어 응답을 적용하지 않았습니다.'
        : r.error === 'RUN_EXPIRED'
          ? '응답 확인 기한이 지나 결과를 적용하지 않았습니다.'
          : r.error === 'BACKLOG_LIMIT'
            ? '결과함 한도로 결과를 저장하지 않았습니다.'
            : '생성 또는 저장이 완료되지 않았습니다.';
  return {
    label: '실패',
    next:
      guide +
      ' 기존 입력과 결과는 유지합니다. 원래 기획과 실행 범위를 확인한 뒤 필요한 수정·새 요청을 직접 결정하세요. 자동 재시도하지 않습니다.',
  };
}
export function executionHistory(
  s: CoraStore,
  actor: string,
  client: string,
  input: { before?: string; state?: string; id?: string; kind?: string; q?: string } = {},
  now = Date.now()
) {
  let before: number | undefined;
  if (input.before !== undefined) {
    before = Number(input.before);
    if (!/^[1-9]\d*$/.test(input.before) || !Number.isSafeInteger(before))
      throw new Error('이전 기록 위치를 확인해 주세요.');
  }
  if (input.state !== undefined && !states.includes(input.state as (typeof states)[number]))
    throw new Error('실행 상태를 확인해 주세요.');
  if (input.id !== undefined && !identifier(input.id))
    throw new Error('실행 기록을 확인해 주세요.');
  if (input.kind !== undefined && !['proposal', 'batch', 'revision'].includes(input.kind))
    throw new Error('실행 종류를 확인해 주세요.');
  if (input.q !== undefined && (typeof input.q !== 'string' || input.q.length > 120))
    throw new Error('검색어는 120자 이내로 입력하세요.');
  const q = (input.q ?? '').trim(),
    kind = input.kind as 'proposal' | 'batch' | 'revision' | undefined;
  if (
    input.id &&
    (input.before !== undefined || input.state !== undefined || input.kind !== undefined || q)
  )
    throw new Error('단일 실행 조회와 검색 조건은 함께 사용할 수 없습니다.');
  const { p } = preparationModules(s),
    campaign = campaignModule(s);
  return s.withClientAccess(actor, client, owner => {
    p.expire(owner, client, now);
    const describe = (r: PreparationRun) => {
      const campaignId = identifier(r.data.campaignId),
        campaignVersion = numeric(r.data.campaignVersion);
      const selected =
        campaignId && campaignVersion && campaign.get(owner, client, campaignId)
          ? campaign.history(owner, client, campaignId).find(v => v.version === campaignVersion)
          : null;
      const projectIds =
        r.kind === 'revision'
          ? [identifier(r.data.projectId)].filter((id): id is string => id !== null)
          : p.runItems(owner, client, r.id);
      const results = projectIds
        .map(id => s.get(owner, id))
        .filter(v => v && v.clientId === client)
        .map(v => ({ id: v!.id, version: v!.version, title: v!.idea }));
      const planIds = Array.isArray(r.data.planIds)
        ? r.data.planIds.filter((id): id is string => !!identifier(id))
        : [];
      const proposals = planIds
        .map(id => campaign.get(owner, client, id))
        .filter(v => v !== null)
        .map(v => ({
          id: v!.id,
          version: 1,
          title:
            campaign.history(owner, client, v!.id).find(x => x.version === 1)?.plan.title ??
            '저장한 기획',
        }));
      return {
        id: r.id,
        followupOf: identifier(r.data.followupOf),
        canStop: actor === owner && r.state === 'running',
        stopped: r.state === 'unknown' && r.error === 'USER_STOPPED',
        receiptAt: typeof r.data.stoppedReceiptAt === 'string' ? r.data.stoppedReceiptAt : null,
        responseReceiptAt:
          typeof r.data.responseReceiptAt === 'string' ? r.data.responseReceiptAt : null,
        kind:
          r.data.campaignProposal === true
            ? '기획 후보'
            : r.kind === 'revision'
              ? '부분 수정'
              : '카드·캡션 제작',
        state: r.state,
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
        status: executionStatus(r),
        brandVersion: numeric(r.data.brandVersion),
        profileVersion: Number.isSafeInteger(r.data.profileVersion)
          ? Number(r.data.profileVersion)
          : null,
        briefId: identifier(r.data.strategyBriefId ?? r.data.briefId),
        campaign: selected
          ? { id: selected.id, version: selected.version, title: selected.plan.title }
          : null,
        results,
        proposals,
        resultVersion: numeric(r.data.resultVersion),
        inputProjectVersion: numeric(r.data.projectVersion),
        provider: typeof r.data.provider === 'string' ? r.data.provider.slice(0, 80) : null,
        model: typeof r.data.model === 'string' ? r.data.model.slice(0, 120) : null,
        cost:
          typeof r.data.cost === 'number' && Number.isFinite(r.data.cost) && r.data.cost >= 0
            ? r.data.cost
            : null,
      };
    };
    const visible = new Map<string, ReturnType<typeof describe>>();
    const page = input.id
      ? { runs: [p.runById(owner, client, input.id)], next: null }
      : p.history(owner, client, before, input.state, {
          kind,
          ...(q
            ? {
                matches: (run: PreparationRun) => {
                  const v = describe(run);
                  const match = [
                    v.id,
                    v.campaign?.title ?? '',
                    ...v.proposals.map(p => p.title),
                    ...v.results.map(p => p.title),
                  ].some(text => text.toLowerCase().includes(q.toLowerCase()));
                  if (match) visible.set(run.id, v);
                  return match;
                },
              }
            : {}),
        });
    if (page.runs.some(r => !r)) throw new Error('NOT_FOUND');
    const runs = page.runs.map(r => visible.get(r!.id) ?? describe(r!));
    return {
      runs,
      next: page.next,
      filters: { q, kind: kind ?? '', state: input.state ?? '' },
      searchNotice:
        '실행 ID·실행 당시 기획 제목·처음 저장한 기획 후보 제목·현재 고객사의 콘텐츠 제목을 검색합니다. 원문 자료·프롬프트·오류 원문은 검색하지 않습니다.',
      operations: operationSnapshot(s, p, owner, client, now),
      notice:
        '기획 후보·카드/캡션 제작·부분 수정 기록입니다. 공개 게시 승인이나 성공을 뜻하지 않습니다. 응답의 비용 정보는 공급사 청구 확정이나 환불 증명이 아닙니다. 비용 누락은 무료가 아니며 재시도하지 않습니다.',
    };
  });
}
export type ExecutionHistory = ReturnType<typeof executionHistory>;
