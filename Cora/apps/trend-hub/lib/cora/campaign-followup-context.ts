import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import type { PreparationRun, PreparationStore } from './preparation';
import { assertCurrentBriefSources, type StrategyStore } from './strategy';
import { operationSnapshot } from '@/lib/ops/operations-status';
export const proposalFollowupKey = (parent: string) => 'campaign-followup:' + parent;
export const proposalFollowupEligible = (run: PreparationRun) =>
  run.kind === 'batch' &&
  run.data.campaignProposal === true &&
  run.state === 'failed' &&
  ['AI_OUTPUT_FORMAT', 'STALE_CONTEXT'].includes(run.error);
export function proposalFollowupContext(
  s: CoraStore,
  p: PreparationStore,
  strategy: StrategyStore,
  owner: string,
  client: string,
  parentId: string,
  selection: { count?: number; sourceIds?: string[] },
  now: number
) {
  const parent = p.runById(owner, client, parentId);
  if (!parent) throw new Error('NOT_FOUND');
  if (!proposalFollowupEligible(parent)) throw new Error('FOLLOWUP_UNAVAILABLE');
  const brief = strategy.briefs(owner, client)[0],
    brand = s.clients.rules(owner, client),
    profile = p.profile(owner, client);
  if (!brief || brief.brandVersion !== brand.version) throw new Error('STALE_CONTEXT');
  assertCurrentBriefSources(strategy, owner, client, brief);
  const count = selection.count ?? 1,
    sourceIds = selection.sourceIds ?? brief.knowledge.slice(0, 5).map(f => f.id);
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 3 ||
    !Array.isArray(sourceIds) ||
    sourceIds.length < 1 ||
    sourceIds.length > 5 ||
    sourceIds.some(id => typeof id !== 'string' || !id) ||
    new Set(sourceIds).size !== sourceIds.length
  )
    throw new Error('FOLLOWUP_INVALID');
  const ids = [...sourceIds].sort(),
    facts = brief.knowledge.filter(f => ids.includes(f.id));
  if (facts.length !== ids.length) throw new Error('FOLLOWUP_INVALID');
  const operations = operationSnapshot(s, p, owner, client, now),
    blockers: { code: string; message: string }[] = [];
  if (
    !facts.some(f => f.text.trim().length >= 10) ||
    facts.reduce((n, f) => n + f.title.length + f.text.length + 4, 0) > 20000
  )
    blockers.push({
      code: 'SOURCES',
      message: '선택 사실 자료의 원문을 확인하세요. 충분한 원문이 필요하고 합계20000자 이내입니다.',
    });
  if (operations.running)
    blockers.push({ code: 'BUSY', message: '현재 고객사에서 처리 중인 요청을 먼저 확인하세요.' });
  if (!operations.clientCalls.remaining || !operations.accountCalls.remaining)
    blockers.push({ code: 'CALL_LIMIT', message: '현재 호출 예약 한도에 여유가 없습니다.' });
  const requireSourceQuotes = parent.data.requireSourceQuotes === true;
  const snapshot = {
    requireSourceQuotes,
    owner,
    client,
    parentId,
    state: parent.state,
    error: parent.error,
    briefId: brief.id,
    briefVersion: brief.version,
    brandVersion: brand.version,
    profileVersion: profile.version,
    memory: p.memoryVersion(owner, client),
    count,
    sourceIds: ids,
  };
  return {
    requireSourceQuotes,
    parent,
    brief,
    brand,
    profile,
    count,
    sourceIds: ids,
    facts,
    operations,
    blockers,
    context: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
  };
}
