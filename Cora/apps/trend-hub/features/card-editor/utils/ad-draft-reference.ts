import type { AdResult } from '@/features/planning/server';

/** Historical provenance only. No brief text, actor, approval or publication permission. */
export type AdDraftReference = {
  clientId: string;
  adId: string;
  conceptIndex: number;
  briefId: string;
  briefVersion: number;
  profileVersion: number;
  brandVersion: number;
};
const keys = [
  'clientId',
  'adId',
  'conceptIndex',
  'briefId',
  'briefVersion',
  'profileVersion',
  'brandVersion',
] as const;
const error = () => new Error('광고 초안의 고객사·결과·브리프 참조를 확인해 주세요.');
export function validateAdDraftReference(
  value: unknown,
  clientId?: string,
  brandVersion?: number
): AdDraftReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error();
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== keys.length || keys.some(k => !(k in v))) throw error();
  for (const k of ['clientId', 'adId', 'briefId'])
    if (typeof v[k] !== 'string' || !v[k] || String(v[k]).length > 80) throw error();
  if (
    !Number.isSafeInteger(v.conceptIndex) ||
    Number(v.conceptIndex) < 0 ||
    Number(v.conceptIndex) > 2
  )
    throw error();
  for (const k of ['briefVersion', 'profileVersion', 'brandVersion'])
    if (!Number.isSafeInteger(v[k]) || Number(v[k]) < 1) throw error();
  if (v.clientId !== clientId || v.brandVersion !== brandVersion) throw error();
  return Object.fromEntries(keys.map(k => [k, v[k]])) as AdDraftReference;
}
export function adDraftReference(result: AdResult, conceptIndex: number): AdDraftReference {
  const b = result.strategyBrief;
  if (!b || !result.clientId || !result.concepts[conceptIndex]) throw error();
  return validateAdDraftReference(
    {
      clientId: result.clientId,
      adId: result.id,
      conceptIndex,
      briefId: b.id,
      briefVersion: b.version,
      profileVersion: b.profileVersion,
      brandVersion: b.brandVersion,
    },
    result.clientId,
    result.concepts[conceptIndex].draft.brandRules?.version
  );
}
