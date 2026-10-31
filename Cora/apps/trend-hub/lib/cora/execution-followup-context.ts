import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import type { PreparationRun, PreparationStore } from './preparation';
import type { CampaignStore } from './campaign';
import { currentCampaignBrief } from './campaign';
import { operationSnapshot } from '@/lib/ops/operations-status';

export const followupKey = (parent: string) => 'followup:' + parent;
export const followupEligible = (run: PreparationRun) =>
  run.kind === 'batch' &&
  run.data.campaignProposal !== true &&
  run.state === 'failed' &&
  ['AI_OUTPUT_FORMAT', 'STALE_CONTEXT', 'BACKLOG_LIMIT'].includes(run.error) &&
  typeof run.data.campaignId === 'string';
/** Inside the scoped transaction, after module initialization. No expiry/writes. */
export function followupContext(
  s: CoraStore,
  p: PreparationStore,
  campaign: CampaignStore,
  owner: string,
  client: string,
  parentId: string,
  now: number
) {
  const parent = p.runById(owner, client, parentId);
  if (!parent) throw new Error('NOT_FOUND');
  // Only determinate response/save failures. A generic provider failure is not
  // proof that it was never processed, and unknown/stopped must not be replayed.
  if (!followupEligible(parent)) throw new Error('FOLLOWUP_UNAVAILABLE');
  const plan = campaign.get(owner, client, parent.data.campaignId as string);
  if (!plan) throw new Error('FOLLOWUP_UNAVAILABLE');
  const brief = currentCampaignBrief(s, owner, client, plan.briefId),
    profile = p.profile(owner, client),
    brand = s.clients.rules(owner, client),
    memory = p.memoryVersion(owner, client);
  const facts = brief.knowledge.filter(k => plan.plan.sourceIds.includes(k.id));
  const operations = operationSnapshot(s, p, owner, client, now),
    blockers: { code: string; message: string }[] = [];
  if (plan.stage !== 'selected')
    blockers.push({ code: 'PLAN_SELECTION', message: '현재 기획을 먼저 검토하고 선택해 주세요.' });
  if (plan.plan.format !== 'carousel')
    blockers.push({
      code: 'VIDEO_PENDING',
      message: '영상 기획은 이 제작 경로에서 실행할 수 없습니다.',
    });
  if (
    !facts.length ||
    facts.every(f => f.text.trim().length < 10) ||
    facts.reduce((n, f) => n + f.title.length + f.text.length + 4, 0) > 20000
  )
    blockers.push({
      code: 'SOURCES',
      message:
        '현재 기획의 사실 자료를 검토해 주세요. 충분한 원문이 필요하고 전체 자료는 20000자 이내입니다.',
    });
  if (operations.running)
    blockers.push({ code: 'BUSY', message: '현재 고객사에서 처리 중인 요청부터 확인해 주세요.' });
  if (!operations.clientCalls.remaining || !operations.accountCalls.remaining)
    blockers.push({ code: 'CALL_LIMIT', message: '현재 호출 예약 한도에 여유가 없습니다.' });
  if (operations.inventory.used + plan.plan.count > profile.settings.maxBacklog)
    blockers.push({
      code: 'BACKLOG_LIMIT',
      message: '새 묶음을 넣을 결과함 재고 여유가 없습니다.',
    });
  const snapshot = {
    parentId,
    parentState: parent.state,
    parentError: parent.error,
    owner,
    client,
    brandVersion: brand.version,
    profileVersion: profile.version,
    memory,
    briefId: brief.id,
    planId: plan.id,
    planVersion: plan.version,
  };
  return {
    parent,
    plan,
    brief,
    profile,
    brand,
    memory,
    operations,
    blockers,
    facts,
    context: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
  };
}
