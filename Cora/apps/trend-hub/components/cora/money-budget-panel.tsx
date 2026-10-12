'use client';
import {useEffect,useRef,useState} from 'react';
import {appendBudgetPage,budgetBlockers,reservationRemaining,reservationStatus,settlementLines,type BudgetResponse} from '@/lib/cora/budget-view';
const won=(n:number)=>n.toLocaleString('ko-KR')+'원';
export function MoneyBudgetPanel({actorId,onIdentityLost}:{actorId:string;onIdentityLost:()=>void}){
 const [data,setData]=useState<BudgetResponse|null>(null),[month,setMonth]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const seq=useRef(0),actor=useRef(actorId);actor.current=actorId;
 useEffect(()=>{setData(null);setMonth('');setError('');setBusy(false);return()=>{seq.current++;};},[actorId]);
 async function read(before?:string){
  if(busy)return;const n=++seq.current,id=actorId;setBusy(true);setError('');
  try{
   const q=new URLSearchParams({actorId:id,records:'1',...(month?{period:month}:{}),...(before?{before}:{})});
   const r=await fetch('/api/cora/budget?'+q,{cache:'no-store'}),v=await r.json();
   if(actor.current!==id||seq.current!==n)return;
   if(!r.ok){if(r.status===401||r.status===409)onIdentityLost();throw new Error(v.error??'비용 예약 기록을 읽지 못했습니다.');}
   if(v.scope!=='own-account'||!v.history||month&&v.history.period!==month)throw new Error('조회 계정이나 월을 확인하지 못했습니다.');
   const next=appendBudgetPage(data,v,before);setData(next);setMonth(next.history.period);
  }catch(e){if(actor.current===id&&seq.current===n){setData(null);setError(e instanceof Error?e.message:'예약 조회 실패');}}
  finally{if(actor.current===id&&seq.current===n)setBusy(false);}
 }
 const b=data?.budget,h=data?.history,remaining=b?reservationRemaining(b):null;
 return <section aria-label="내 계정의 월별 비용 예약" className="my-4 space-y-3">
  <h2>내 계정의 월별 비용 예약</h2>
  <p>로그인한 내 계정의 모든 고객사·개인 AI 요청 예약을 확인합니다. 선택한 고객사의 다른 팀원 기록은 포함하지 않습니다.</p>
  <div className="flex flex-wrap items-end gap-3"><label>조회 월 (한국 시간)<input className="block" aria-label="예약 조회 월" type="month" min="1000-01" max="9999-11" value={month} disabled={busy} onChange={e=>{seq.current++;setMonth(e.target.value);setData(null);setError('');}}/></label><button disabled={busy} onClick={()=>void read()}>예약 기록 새로고침</button></div>
  {busy&&<p role="status">예약 기록 확인 중…</p>}{error&&<p role="alert">{error}</p>}
  {!data&&!busy&&!error&&<p>새로고침하면 현재 월 설정과 선택한 월의 기록을 읽습니다. 설정이나 예약액은 바뀌지 않습니다.</p>}
  {b&&h&&<>
   <div className="rounded-lg border p-3" aria-label="현재 월 예약 설정"><h3>현재 월 설정 · {b.period}</h3>
    {b.monthlyLimitWon!==null?<p>월 예약 한도 {won(b.monthlyLimitWon)} · 호출당 예약 {won(b.perCallReserveWon!)}</p>:<p>{b.enabled?'서버 예약 설정 확인 필요':'월 금액 예약 한도가 설정되지 않았습니다. 무료 또는 무제한을 뜻하지 않습니다.'}</p>}
    <p>확인된 현재 월 예약액 {won(b.reservedWon)} · 기록 {b.trackedCalls}건 · 예약 누락 {b.untrackedCalls}건 · 손상 {b.invalidRecords}건</p>
    <p>추가 예약 여유: {remaining===null?'현재 설정·기록으로 안내할 수 없음':won(remaining)}</p>
    {b.blocked&&<p role="status">{budgetBlockers[b.blocked]??'현재 조건에서 새 AI 요청이 차단됩니다.'}</p>}
   </div>
   <div aria-label="선택 월 예약 기록"><h3>선택한 월의 기록 · {h.period}</h3>
    <p>{h.reservationTotalComplete?'전체 예약 기록 합계':'확인된 일부 예약액'} {won(h.totals.reservedWon)} · 기록 {h.totals.trackedCalls}건 · 예약 누락 {h.totals.untrackedCalls}건 · 손상 {h.totals.invalidRecords}건</p>
    {!h.reservationTotalComplete&&<p>누락·손상 기록 때문에 전체 금액을 확정할 수 없습니다. 0원이나 예약 해제로 처리하지 않습니다.</p>}
    <p className="text-sm">표시 {h.records.length}건 · 합계는 선택 월 전체를 기준으로 합니다. 페이지를 읽는 사이 새 기록이 등록되면 합계가 바뀔 수 있습니다.</p>
    {!h.records.length&&<p>선택한 월에 저장된 호출 예약 기록이 없습니다.</p>}
    <details><summary>예약 기록 {h.records.length}건 펼치기</summary><ul className="space-y-2">{h.records.map(r=><li key={r.id} className="rounded-lg border p-3 break-words"><b>{r.title} · {reservationStatus[r.status]}</b><p>{r.createdAt} · {r.clientId?'고객사 작업':'개인 작업'}</p><p>기록 ID {r.id}</p>{r.reservation?<p>예약 {won(r.reservation.reservedWon)} · 당시 월 한도 {won(r.reservation.monthlyLimitWon)}</p>:<p>예약액 확인 불가</p>}</li>)}</ul></details>
    {h.next&&<button disabled={busy} onClick={()=>void read(h.next!)}>이전 예약 기록 더 보기</button>}
   </div>
   {data.settlement&&<div className="rounded-lg border p-3" aria-label="선택 월 사용량과 정산 근거"><h3>선택한 월의 사용량·비용 근거 · {data.settlement.period}</h3>
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">{settlementLines(data.settlement).map(([k,v])=><div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {data.settlement.conflicts.calls>0&&<p role="status">같은 호출에 서로 다른 금액 기록 {data.settlement.conflicts.records}건이 있어 처음 기록을 유지하고 정산을 확정하지 않습니다.</p>}
    {data.settlement.invalidRecords>0&&<p role="status">읽을 수 없는 근거 기록 {data.settlement.invalidRecords}건은 합계에서 제외했고 0원으로 처리하지 않았습니다.</p>}
    <p className="text-sm">{data.settlementNote}</p>
   </div>}
  </>}
  <p className="text-sm">실제 청구액: {data?.settlement?.settlementVerified?'선택 월 전체 청구서 대조 완료':'미확인'} · 정산: {data?.settlement?.settlementVerified?'선택 월 확인':'미검증'} · 공급사 실제 과금 상한: 미검증. 원화 예약액은 공급사 가격·환율·청구액을 검증한 값이 아닙니다. 실패·중단·비용 미확인도 예약을 유지합니다. 이 화면은 예약 조회만 하며 호출 결과의 성공·실패를 판정하지 않습니다.</p>
 </section>;
}
