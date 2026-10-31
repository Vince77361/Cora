import type { CoraStore } from '@/lib/db/store';
import { productionRequestState, scopedProductionRequest } from './production-requests';
import { scopedProductionLease } from './production-claims';
import {
  productionResultsModule,
  productionCardDrafts,
  productionSceneDrafts,
  resultDigest,
  newResultId,
  type ProductionResult,
  type ProductionResultFormat,
} from './production-results';
const id = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 80)
    throw new Error('제작 요청과 예약 ID를 확인해 주세요.');
  return v;
};
const ver = (v: unknown) => {
  if (!Number.isSafeInteger(v) || Number(v) < 1)
    throw new Error('제작 요청과 예약 버전을 확인해 주세요.');
  return Number(v);
};
export function productionResultState(
  s: CoraStore,
  actor: string,
  client: string,
  requestId: string
) {
  id(requestId);
  productionRequestState(s, actor, client, requestId);
  return s.withClientAccess(actor, client, owner => ({
    result: productionResultsModule(s).get(owner, client, requestId),
  }));
}
export function submitProductionCards(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  now = Date.now()
): { result: ProductionResult; reused: boolean } {
  return submitProductionResult(s, actor, client, input, 'cora-editor-cards-v1', now);
}
export function submitProductionScenes(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  now = Date.now()
): { result: ProductionResult; reused: boolean } {
  return submitProductionResult(s, actor, client, input, 'cora-editor-scenes-v1', now);
}
function submitProductionResult(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  format: ProductionResultFormat,
  now: number
): { result: ProductionResult; reused: boolean } {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('제작 결과 시각을 확인해 주세요.');
  if (
    input.action !== (format === 'cora-editor-cards-v1' ? 'submit-card' : 'submit-scenes') ||
    input.confirm !== true
  )
    throw new Error('편집 초안 결과 저장을 확인해 주세요.');
  const requestId = id(input.requestId),
    leaseId = id(input.leaseId),
    requestVersion = ver(input.requestVersion),
    expected = ver(input.version);
  productionRequestState(s, actor, client, requestId);
  const m = productionResultsModule(s);
  const check = (owner: string) => {
    const packet = scopedProductionRequest(s, owner, client, requestId).packet;
    const drafts = (
        format === 'cora-editor-cards-v1' ? productionCardDrafts : productionSceneDrafts
      )(packet, input.result),
      digest = resultDigest(drafts),
      prior = m.row(owner, client, requestId);
    // An identical acknowledged receipt is a read only, including after expiry/condition changes.
    // Current client access is still required. It must never recreate deleted/moved projects.
    if (prior) {
      if (prior.actor_id !== actor) throw new Error('LEASE_FORBIDDEN');
      if (
        (prior.format ?? 'cora-editor-cards-v1') !== format ||
        prior.lease_id !== leaseId ||
        prior.lease_version !== expected ||
        prior.request_version !== requestVersion ||
        prior.digest !== digest
      )
        throw new Error('CONFLICT');
      return { drafts, digest, prior: m.get(owner, client, requestId)! };
    }
    scopedProductionLease(
      s,
      owner,
      client,
      actor,
      requestId,
      requestVersion,
      leaseId,
      expected,
      now
    );
    return { drafts, digest, prior: null };
  };
  const preflight = s.withClientAccess(actor, client, check);
  if (!preflight.prior && !m.hasFormat()) m.ensure();
  return s.withClientAccess(actor, client, (owner, saveDraft) => {
    const v = check(owner);
    if (v.prior) return { result: v.prior, reused: true };
    // The complete batch, project revisions and receipt share the permission/lease/context transaction.
    const projects = v.drafts.map(d => {
      const p = saveDraft(d);
      return { id: p.id, version: p.version };
    });
    const result: ProductionResult = {
      id: newResultId(),
      requestId,
      requestVersion,
      leaseId,
      leaseVersion: expected,
      actorId: actor,
      createdAt: new Date(now).toISOString(),
      format,
      projects,
    };
    return { result: m.save(owner, client, result, v.digest), reused: false };
  });
}
