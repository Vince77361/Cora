import type {StrategyDraft} from './strategy-model';
export const undecidedKpiAnswer='KPI 미정: 아직 확인할 지표를 정하지 않았습니다.';
/** Explicit human choice for an empty answer only. No inferred metric or automatic save. */
export function chooseUndecidedKpi(draft:StrategyDraft):StrategyDraft{
 if(draft.answers.kpi.trim())throw new Error('기존 KPI 답변을 먼저 직접 비운 뒤 미정을 선택해 주세요.');
 return {...draft,answers:{...draft.answers,kpi:undecidedKpiAnswer}};
}
