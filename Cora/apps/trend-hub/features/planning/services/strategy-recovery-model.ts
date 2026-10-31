import {
  validateSourceOrigin,
  validateStrategy,
  type SourceOrigin,
  type StrategyDraft,
  type Proposal,
} from './strategy-model';
export type StrategyRecovery = {
  version: number;
  draft: StrategyDraft;
  proposal: Proposal | null;
  expectedProposal: Proposal | null;
  material: { title: string; text: string; url: string; origin?: SourceOrigin };
  snapshotText: string;
  updatedAt: string;
};
/** Preserve incomplete input, including empty proposal fields and invalid raw JSON. This is not a production save or fact validation. */
export function validateStrategyRecovery(input: unknown): StrategyRecovery {
  const v = input as StrategyRecovery;
  if (!v || !Number.isSafeInteger(v.version) || v.version < 0)
    throw new Error('복구 기준 버전을 확인해 주세요.');
  const text = (x: unknown, max: number) => {
    if (typeof x !== 'string' || x.length > max)
      throw new Error('복구 입력의 길이와 형식을 확인해 주세요.');
    return x;
  };
  if (!v.draft || !Array.isArray(v.draft.knowledge))
    throw new Error('복구 초안 형식을 확인해 주세요.');
  const checked = validateStrategy({
    ...v.draft,
    knowledge: v.draft.knowledge.map(k => ({ ...k, enabled: false })),
  });
  const draft: StrategyDraft = {
    ...checked,
    answers: { ...checked.answers },
    knowledge: checked.knowledge.map((k, i) => ({ ...k, enabled: v.draft.knowledge[i].enabled })),
  };
  for (const k of Object.keys(draft.answers) as (keyof StrategyDraft['answers'])[])
    draft.answers[k] = text(v.draft.answers[k], 2000);
  if (draft.knowledge.some(k => typeof k.enabled !== 'boolean'))
    throw new Error('복구 자료 선택 형식을 확인해 주세요.');
  const proposal = (p: unknown): Proposal | null => {
    if (p == null) return null;
    const x = p as Proposal;
    if (
      !Array.isArray(x.series) ||
      x.series.length < 1 ||
      x.series.length > 5 ||
      !Array.isArray(x.questions) ||
      x.questions.length > 5
    )
      throw new Error('복구 제안 형식을 확인해 주세요.');
    return {
      summary: text(x.summary, 2000),
      series: x.series.map(s => {
        if (!s || !Array.isArray(s.sourceIds) || s.sourceIds.length > 20)
          throw new Error('복구 제안의 자료 한도를 확인해 주세요.');
        return {
          title: text(s.title, 160),
          format: text(s.format, 80),
          reason: text(s.reason, 1000),
          observe: text(s.observe, 500),
          sourceIds: s.sourceIds.map(id => text(id, 80)),
        };
      }),
      questions: x.questions.map(q => text(q, 500)),
    };
  };
  const updatedAt = text(v.updatedAt, 40);
  if (!Number.isFinite(Date.parse(updatedAt))) throw new Error('복구 기록 시각을 확인해 주세요.');
  return {
    version: v.version,
    draft,
    proposal: proposal(v.proposal),
    expectedProposal: proposal(v.expectedProposal),
    material: {
      title: text(v.material?.title, 160),
      text: text(v.material?.text, 6000),
      url: text(v.material?.url, 1000),
      ...(v.material?.origin ? { origin: validateSourceOrigin(v.material.origin) } : {}),
    },
    snapshotText: text(v.snapshotText, 1000000),
    updatedAt,
  };
}
export function hasRecoveryChanges(
  r: StrategyRecovery,
  profile: { version: number; draft: StrategyDraft },
  proposal: Proposal | null
) {
  return (
    JSON.stringify(r.draft) !== JSON.stringify(profile.draft) ||
    JSON.stringify(r.proposal) !== JSON.stringify(proposal) ||
    !!r.material.title ||
    !!r.material.text ||
    !!r.material.url ||
    !!r.snapshotText
  );
}
export function recoveryRestoreVersion(
  r: StrategyRecovery,
  profile: { version: number; draft: StrategyDraft }
) {
  return JSON.stringify(r.draft) === JSON.stringify(profile.draft) ? profile.version : r.version;
}
export function recoveryFingerprint(r: StrategyRecovery) {
  const { updatedAt, ...body } = r;
  return JSON.stringify(body);
}
