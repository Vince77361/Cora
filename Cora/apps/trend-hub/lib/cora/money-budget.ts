import type {DatabaseSync} from 'node:sqlite';

// A server-configured reservation is not a provider bill or a currency conversion.
// Unknown, stopped and failed calls keep their full reservation until the month ends.
export type MoneyBudgetPolicy={version:1;currency:'KRW';monthlyLimitWon:number;perCallReserveWon:number};
type Reservation={version:1;currency:'KRW';period:string;reservedWon:number;monthlyLimitWon:number};
const won=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=1_000_000_000;
export function parseMoneyBudgetPolicy(raw:unknown):MoneyBudgetPolicy|null {
 if(raw===undefined||raw===null||raw==='')return null;
 let value:unknown=raw;
 if(typeof raw==='string'){try{value=JSON.parse(raw);}catch{throw new Error('BUDGET_POLICY_INVALID');}}
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('BUDGET_POLICY_INVALID');
 const p=value as Record<string,unknown>;
 if(Object.keys(p).some(k=>!['version','currency','monthlyLimitWon','perCallReserveWon'].includes(k))||p.version!==1||p.currency!=='KRW'||!won(p.monthlyLimitWon)||!won(p.perCallReserveWon,1))throw new Error('BUDGET_POLICY_INVALID');
 return {version:1,currency:'KRW',monthlyLimitWon:p.monthlyLimitWon,perCallReserveWon:p.perCallReserveWon};
}
export function budgetMonth(now:number){
 if(!Number.isFinite(now)||!Number.isFinite(new Date(now).getTime()))throw new Error('BUDGET_POLICY_INVALID');
 const d=new Date(now+9*3600_000),y=d.getUTCFullYear(),m=d.getUTCMonth();
 return {period:`${y}-${String(m+1).padStart(2,'0')}`,start:new Date(Date.UTC(y,m,1)-9*3600_000).toISOString(),end:new Date(Date.UTC(y,m+1,1)-9*3600_000).toISOString()};
}
export function moneyBudgetState(db:DatabaseSync,owner:string,raw:unknown,now=Date.now()){
 const month=budgetMonth(now);let policy:MoneyBudgetPolicy|null=null,invalidPolicy=false;
 try{policy=parseMoneyBudgetPolicy(raw);}catch{invalidPolicy=true;}
 const rows=db.prepare("SELECT data FROM work_items WHERE user_id=? AND kind='run' AND created>=? AND created<?").all(owner,month.start,month.end) as {data:string}[];
 let reservedWon=0,trackedCalls=0,untrackedCalls=0,invalidRecords=0;
 for(const row of rows){
  let r:unknown;try{r=JSON.parse(row.data).moneyReservation;}catch{invalidRecords++;continue;}
  if(r===undefined){untrackedCalls++;continue;}
  if(!r||typeof r!=='object'||Array.isArray(r)){invalidRecords++;continue;}
  const v=r as Record<string,unknown>;
  if(v.version!==1||v.currency!=='KRW'||v.period!==month.period||!won(v.reservedWon,1)||!won(v.monthlyLimitWon)||Object.keys(v).some(k=>!['version','currency','period','reservedWon','monthlyLimitWon'].includes(k))){invalidRecords++;continue;}
  reservedWon+=v.reservedWon;trackedCalls++;
 }
 if(!Number.isSafeInteger(reservedWon))invalidRecords++;
 const blocked=invalidPolicy?'BUDGET_POLICY_INVALID':policy&&invalidRecords?'BUDGET_RECORD_INVALID':policy&&untrackedCalls?'BUDGET_UNTRACKED_CALLS':policy&&reservedWon+policy.perCallReserveWon>policy.monthlyLimitWon?'BUDGET_LIMIT':null;
 return {period:month.period,timeZone:'Asia/Seoul',enabled:policy!==null||invalidPolicy,currency:'KRW',monthlyLimitWon:policy?.monthlyLimitWon??null,perCallReserveWon:policy?.perCallReserveWon??null,reservedWon,remainingReservationWon:policy?Math.max(0,policy.monthlyLimitWon-reservedWon):null,trackedCalls,untrackedCalls,invalidRecords,blocked,actualCostWon:null,settlementVerified:false,providerChargeCapVerified:false};
}
/** Must run inside the same BEGIN IMMEDIATE as the new call record. */
export function reserveMoneyBudget(db:DatabaseSync,owner:string,raw:unknown,now:number):Reservation|undefined {
 const policy=parseMoneyBudgetPolicy(raw);if(!policy)return undefined;
 const state=moneyBudgetState(db,owner,policy,now);if(state.blocked)throw new Error(state.blocked);
 return {version:1,currency:'KRW',period:state.period,reservedWon:policy.perCallReserveWon,monthlyLimitWon:policy.monthlyLimitWon};
}
export const moneyBudgetMessage=(code:string)=>({
 BUDGET_LIMIT:'월 원화 예약액 한도에 도달했습니다. 자동 재시도하거나 모델을 바꾸지 않습니다.',
 BUDGET_POLICY_INVALID:'서버의 원화 비용 예약 설정을 확인해 주세요. AI 요청을 시작하지 않았습니다.',
 BUDGET_RECORD_INVALID:'비용 예약 기록을 확인할 수 없어 AI 요청을 시작하지 않았습니다.',
 BUDGET_UNTRACKED_CALLS:'이번 달에 원화 비용 예약이 없는 과거 호출이 있습니다. 정산 확인 전 새 AI 요청을 시작하지 않습니다.'
} as Record<string,string>)[code];
export function moneyBudgetFailure(e:unknown){const code=e instanceof Error?e.message:'';const error=moneyBudgetMessage(code);return error?{error,status:code==='BUDGET_LIMIT'?429:code==='BUDGET_UNTRACKED_CALLS'?409:503}:null;}
