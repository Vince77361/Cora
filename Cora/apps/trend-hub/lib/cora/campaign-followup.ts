import type { CoraStore } from './store';
import { PreparationStore } from './preparation';
import { strategyModule } from './strategy';
import { campaignModule, proposeCampaign } from './campaign';
import type { PrepGenerator } from './preparation-service';
import { proposalFollowupContext, proposalFollowupKey } from './campaign-followup-context';
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(id);
export function campaignFollowup(
  s: CoraStore,
  actor: string,
  client: string,
  parentId: string,
  selection: { count?: number; sourceIds?: string[] } = {}
) {
  if (!validId(parentId)) throw new Error('FOLLOWUP_INVALID');
  campaignModule(s);
  const strategy = strategyModule(s),
    p = s.module('preparation', db => new PreparationStore(db));
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('OWNER_REQUIRED');
    const v = proposalFollowupContext(
        s,
        p,
        strategy,
        owner,
        client,
        parentId,
        selection,
        Date.now()
      ),
      previous = p.run(owner, client, 'campaign-ideas:' + proposalFollowupKey(parentId));
    if (previous && previous.data.followupOf !== parentId) throw new Error('CONFLICT');
    return {
      parentId,
      requireSourceQuotes: v.requireSourceQuotes,
      context: v.context,
      brief: { id: v.brief.id, version: v.brief.version },
      brandVersion: v.brand.version,
      profileVersion: v.profile.version,
      count: v.count,
      sourceIds: v.sourceIds,
      sources: v.facts.map(f => ({ id: f.id, title: f.title })),
      availableSources: v.brief.knowledge.map(f => ({ id: f.id, title: f.title })),
      blockers: v.blockers,
      canStart: !previous && !v.blockers.length,
      previous: previous ? { id: previous.id, state: previous.state } : null,
      quotas: { client: v.operations.clientCalls, account: v.operations.accountCalls },
      notice:
        '현재 확정 방향의 자료로 별도 기획 후보를 요청합니다. 이전 자료·판단·승인을 복사하지 않습니다. 이전 비용은 되돌리지 않으며 새 호출 비용이 발생할 수 있습니다. 후보는 자동으로 선택·제작·게시하지 않습니다.',
    };
  });
}
export async function startCampaignFollowup(
  s: CoraStore,
  actor: string,
  input: unknown,
  generate: PrepGenerator
) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('FOLLOWUP_INVALID');
  const b = input as Record<string, unknown>;
  if (
    b.action !== 'proposal-followup' ||
    b.confirm !== true ||
    !validId(b.clientId) ||
    !validId(b.id) ||
    !validId(b.briefId) ||
    typeof b.context !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.context)
  )
    throw new Error('FOLLOWUP_INVALID');
  if (
    !Number.isSafeInteger(b.count) ||
    Number(b.count) < 1 ||
    Number(b.count) > 3 ||
    !Array.isArray(b.sourceIds) ||
    b.sourceIds.length < 1 ||
    b.sourceIds.length > 5 ||
    b.sourceIds.some(v => typeof v !== 'string' || !v) ||
    new Set(b.sourceIds).size !== b.sourceIds.length
  )
    throw new Error('FOLLOWUP_INVALID');
  const preview = campaignFollowup(s, actor, b.clientId, b.id, {
    count: Number(b.count),
    sourceIds: b.sourceIds as string[],
  });
  const result = await proposeCampaign(
    s,
    actor,
    b.clientId,
    {
      requestKey: proposalFollowupKey(b.id),
      briefId: b.briefId,
      count: b.count,
      sourceIds: b.sourceIds,
      requireSourceQuotes: preview.requireSourceQuotes,
      feedback: [],
    },
    generate,
    { parentId: b.id, context: b.context }
  );
  return {
    id: result.run!.id,
    state: result.run!.state,
    reused: result.reused === true,
    parentId: b.id,
  };
}
