import type { StrategyDraft } from './strategy-model';
export const undecidedKpiAnswer = '아직 안 정함: 무엇을 보고 다음 콘텐츠를 바꿀지 나중에 정합니다.';
/** 10/27 전 문구. 이미 저장된 운영 초안에서 '아직 안 정함'으로 읽는다. */
export const legacyUndecidedKpiAnswer = 'KPI 미정: 아직 확인할 지표를 정하지 않았습니다.';
export const isUndecidedKpi = (a: string) =>
  a === undecidedKpiAnswer || a === legacyUndecidedKpiAnswer;
/** Explicit human choice for an empty answer only. No inferred metric or automatic save. */
export function chooseUndecidedKpi(draft: StrategyDraft): StrategyDraft {
  if (draft.answers.kpi.trim())
    throw new Error("적어 둔 답을 먼저 지운 뒤 '아직 정하지 않기'를 골라 주세요.");
  return { ...draft, answers: { ...draft.answers, kpi: undecidedKpiAnswer } };
}
