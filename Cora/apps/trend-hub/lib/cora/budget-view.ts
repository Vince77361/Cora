import type {moneyBudgetRecords,moneyBudgetState} from './money-budget';

export type BudgetResponse={scope:'own-account';budget:ReturnType<typeof moneyBudgetState>;history:ReturnType<typeof moneyBudgetRecords>;note:string};
export const reservationStatus={tracked:'예약액 기록',untracked:'예약 기록 없음',invalid:'기록 손상'};
export const budgetBlockers:Record<string,string>={
 BUDGET_LIMIT:'다음 호출의 예약액이 월 한도를 넘습니다. 새 AI 요청이 차단됩니다.',
 BUDGET_POLICY_INVALID:'서버 예약 설정을 읽을 수 없어 새 AI 요청이 차단됩니다.',
 BUDGET_RECORD_INVALID:'손상된 예약 기록이 있어 새 AI 요청이 차단됩니다.',
 BUDGET_UNTRACKED_CALLS:'예약액이 없는 과거 호출이 있어 새 AI 요청이 차단됩니다.'
};
export function reservationRemaining(b:BudgetResponse['budget']){
 // A partial ledger is never presented as an available spending allowance.
 return b.enabled&&!b.blocked&&b.untrackedCalls===0&&b.invalidRecords===0?b.remainingReservationWon:null;
}
export function appendBudgetPage(previous:BudgetResponse|null,next:BudgetResponse,before?:string):BudgetResponse{
 if(!before)return next;
 if(!previous||previous.history.period!==next.history.period||previous.history.next!==before)throw new Error('조회 월이나 이전 기록 위치가 바뀌었습니다. 첫 페이지를 다시 확인해 주세요.');
 const ids=new Set(previous.history.records.map(r=>r.id));
 if(next.history.records.some(r=>ids.has(r.id)))throw new Error('중복된 예약 기록을 받았습니다. 첫 페이지를 다시 확인해 주세요.');
 return {...next,history:{...next.history,records:[...previous.history.records,...next.history.records]}};
}
