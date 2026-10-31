import type { CoraStore } from './store';
import { campaignModule } from './campaign';
import { preparationModules, prepareBatch, type PrepDeps } from './preparation-service';
import { followupContext, followupKey } from './execution-followup-context';
const validId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(v);
export function executionFollowup(
  s: CoraStore,
  actor: string,
  client: string,
  parentId: string,
  now = Date.now()
) {
  if (!validId(parentId)) throw new Error('FOLLOWUP_INVALID');
  const { p } = preparationModules(s),
    campaign = campaignModule(s);
  return s.withClientAccess(actor, client, owner => {
    if (actor !== owner) throw new Error('OWNER_REQUIRED');
    const value = followupContext(s, p, campaign, owner, client, parentId, now),
      previous = p.run(owner, client, followupKey(parentId));
    if (previous && previous.data.followupOf !== parentId) throw new Error('CONFLICT');
    return {
      parentId,
      context: value.context,
      campaign: { id: value.plan.id, version: value.plan.version, title: value.plan.plan.title },
      brandVersion: value.brand.version,
      profileVersion: value.profile.version,
      briefVersion: value.brief.version,
      count: value.plan.plan.count,
      slideCount: value.plan.plan.slideCount,
      sources: value.facts.map(f => ({ id: f.id, title: f.title })),
      blockers: value.blockers,
      canStart: !previous && !value.blockers.length,
      previous: previous ? { id: previous.id, state: previous.state } : null,
      quotas: { client: value.operations.clientCalls, account: value.operations.accountCalls },
      notice:
        '현재 선택한 기획으로 별도 생성 요청을 보냅니다. 이전 요청의 과금은 되돌리지 않으며 새 호출 비용이 발생할 수 있습니다. 현재 자료·버전을 확인해 주세요. 과거 입력·승인·기억을 복사하거나 자동 실행을 켜지 않습니다.',
    };
  });
}
export async function startExecutionFollowup(
  s: CoraStore,
  actor: string,
  input: unknown,
  deps: PrepDeps
) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('FOLLOWUP_INVALID');
  const b = input as Record<string, unknown>;
  const campaign = b.campaign as { id?: unknown; version?: unknown } | undefined;
  if (
    b.action !== 'followup' ||
    b.confirm !== true ||
    !validId(b.clientId) ||
    !validId(b.id) ||
    typeof b.context !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.context) ||
    !campaign ||
    !validId(campaign.id) ||
    !Number.isSafeInteger(campaign.version) ||
    Number(campaign.version) < 1
  )
    throw new Error('FOLLOWUP_INVALID');
  const result = await prepareBatch(
    s,
    actor,
    b.clientId,
    followupKey(b.id),
    deps,
    false,
    { id: campaign.id, version: Number(campaign.version) },
    { parentId: b.id, context: b.context }
  );
  return {
    id: result.run!.id,
    state: result.run!.state,
    reused: result.reused === true,
    parentId: b.id,
  };
}
