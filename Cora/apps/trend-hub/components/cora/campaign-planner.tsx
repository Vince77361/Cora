"use client";
import {useEffect,useRef,useState} from 'react';
import {planSeed,type CampaignEntry,type ContentPlan,type PlanStage} from '@/lib/cora/campaign-model';
import type {StrategyBrief} from '@/lib/cora/strategy-model';
import type {PreparationRun} from '@/lib/cora/preparation';

type State={entries:CampaignEntry[];history:CampaignEntry[];briefs:StrategyBrief[];proposals:PreparationRun[];calls:number;callLimit:number};
const labels:Record<PlanStage,string>={candidate:'후보',selected:'선택',held:'보류',excluded:'제외'};
type LocalDraft={id:string;version:number;briefId:string;plan:ContentPlan;decision:string};
async function api<T>(url:string,payload?:unknown):Promise<T>{
  const r=await fetch(url,payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{cache:'no-store'}),v=await r.json();
  if(!r.ok)throw new Error(v.error??'요청을 처리하지 못했습니다.');return v;
}
export function CampaignPlanner({actorId,clientId,brief,owner,blocked}:{actorId:string;clientId:string;brief:StrategyBrief|undefined;owner:boolean;blocked:boolean}) {
  const [state,setState]=useState<State|null>(null),[form,setForm]=useState<LocalDraft|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[recovery,setRecovery]=useState<LocalDraft|null>(null);
  const [proposalCount,setProposalCount]=useState(2),[proposalSources,setProposalSources]=useState<string[]>([]);
  const mounted=useRef(false),inflight=useRef(false),sequence=useRef(0),key=`cora-campaign-draft:${actorId}:${clientId}`;
  async function request<T>(payload:Record<string,unknown>,url='/api/cora/campaign'){return api<T>(url,{...payload,actorId,clientId});}
  async function refresh(history='') {
    const seq=++sequence.current,v=await api<State>('/api/cora/campaign?'+new URLSearchParams({actorId,clientId,...(history?{history}:{})}));
    if(mounted.current&&seq===sequence.current)setState(v);return v;
  }
  useEffect(()=>{
    mounted.current=true;
    refresh().catch(e=>{if(mounted.current)setMessage(e.message);});
    try{const raw=sessionStorage.getItem(key);if(raw){const v=JSON.parse(raw);if(v&&typeof v.id==='string'&&typeof v.briefId==='string'&&Number.isSafeInteger(v.version)&&typeof v.decision==='string'&&v.plan&&typeof v.plan.title==='string'&&Array.isArray(v.plan.sourceIds))setRecovery(v);else setMessage('복구 기록 형식을 확인해 주세요.');}}catch{setMessage('이 탭의 복구 기록을 읽지 못했습니다.');}
    return()=>{mounted.current=false;sequence.current++;};
  },[actorId,clientId]); // Parent keys this component by identity + client.
  useEffect(()=>{setProposalSources(brief?.knowledge.map(k=>k.id)??[]);},[brief?.id]);
  function edit(next:LocalDraft) {
    setForm(next);
    try{sessionStorage.setItem(key,JSON.stringify(next));}catch{setMessage('미저장 기획을 이 탭에 보관하지 못했습니다. 저장하거나 입력을 따로 보관해 주세요.');}
  }
  function clearCache(){try{sessionStorage.removeItem(key);setRecovery(null);}catch{setMessage('서버 저장은 완료했지만 이 탭의 복구 사본을 지우지 못했습니다.');}}
  async function act(fn:()=>Promise<void>){if(inflight.current)return;inflight.current=true;setBusy(true);setMessage('');try{await fn();}catch(e){if(mounted.current)setMessage(e instanceof Error?e.message:'작업 실패');}finally{inflight.current=false;if(mounted.current)setBusy(false);}}
  function open(v:CampaignEntry) {
    if(dirty){setMessage('현재 기획 입력을 먼저 저장한 뒤 다른 후보를 열어 주세요. 미저장 입력은 이 탭에 보관됩니다.');return;}
    // Do not overwrite the previous candidate's recovery until the new one is edited.
    setForm({id:v.id,version:v.version,briefId:v.briefId,plan:v.plan,decision:v.decision});
    act(async()=>{await refresh(v.id);});
  }
  function newPlan(index?:number){if(!brief)return;if(dirty){setMessage('현재 기획 입력을 먼저 저장한 뒤 새 후보를 작성해 주세요.');return;}setForm({id:'',version:0,briefId:brief.id,plan:planSeed(brief,index),decision:''});}
  const formBrief=state?.briefs.find(b=>b.id===form?.briefId)??(brief?.id===form?.briefId?brief:undefined);
  const current=state?.entries.find(e=>e.id===form?.id);
  const dirty=!!form&&(!current||JSON.stringify(form.plan)!==JSON.stringify(current.plan)||form.decision!==current.decision||form.version!==current.version);
  const update=(patch:Partial<ContentPlan>)=>{if(form)edit({...form,plan:{...form.plan,...patch}});};
  async function save(stage:PlanStage) {
    if(!form)throw new Error('후보를 먼저 작성해 주세요.');
    if(!form.id&&stage!=='candidate')throw new Error('먼저 후보를 저장해 주세요.');
    const v=await request<{entry:CampaignEntry}>(form.id?{action:'update',id:form.id,version:form.version,plan:form.plan,stage,decision:form.decision}:{action:'create',briefId:form.briefId,requestKey:crypto.randomUUID(),plan:form.plan});
    if(!mounted.current)return;clearCache();setForm({id:v.entry.id,version:v.entry.version,briefId:v.entry.briefId,plan:v.entry.plan,decision:v.entry.decision});await refresh(v.entry.id);setMessage(`기획 v${v.entry.version}을 ${labels[v.entry.stage]} 상태로 저장했습니다. 자동 실행·게시 승인이 아닙니다.`);
  }
  function exportPlan(v:CampaignEntry){
    const b=state?.briefs.find(b=>b.id===v.briefId),content={format:'cora-production-request-v1',request:v,brief:b?{...b,knowledge:b.knowledge.filter(k=>v.plan.sourceIds.includes(k.id)),snapshot:null}:null,notice:'사람이 선택한 기획이며 사실 검증·게시 승인이 아닙니다. 영상 제작 연결은 검증 대기입니다.'};
    const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=`cora-content-plan-${v.id}-v${v.version}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <>
    <section><h2>어떤 콘텐츠를 만들지 먼저 고르세요</h2><p>확정한 시리즈에서 후보를 만들고 독자 질문·메시지·구성·출처를 다듬습니다. 선택한 버전만 제작기에 전달하며 기존 반복 제작 설정은 바뀌지 않습니다.</p>
      {blocked&&<p className="notice">운영 입력의 미저장 변경을 먼저 저장·확정하세요. 현재 기획은 기존 확정 브리프를 사용합니다.</p>}
      {!brief?<p>먼저 브랜드 지식과 운영 방향을 저장하고 브리프를 확정하세요.</p>:<><p className="muted">확정 브리프 v{brief.version} · {brief.createdAt}</p><div className="row">
        <button disabled={!owner||busy||blocked} onClick={()=>newPlan()}>직접 콘텐츠 후보 작성</button>
        {brief.proposal?.series.map((s,i)=><button key={i} disabled={!owner||busy||blocked} onClick={()=>newPlan(i)}>{s.title}에서 후보 작성</button>)}
      </div></>}
      {brief&&<details><summary>AI가 콘텐츠 후보를 먼저 제안하게 하기</summary><p>선택한 자료로 독자 질문·제목·메시지·구성·CTA 후보를 만듭니다. 카드나 영상 파일을 만드는 호출과는 별개이며, 선택·수정 후 제작합니다.</p><p className="muted">기획·준비·부분 수정 공통 호출: {state?.calls??'확인 중'} / {state?.callLimit??'확인 중'} · 동일 브리프·자료·제안 수는 기존 실행을 재사용합니다. 실패한 실행은 자동으로 재호출하지 않습니다.</p>
        <fieldset disabled={!owner||busy||blocked}><label>AI 후보 수<select aria-label="AI 기획 후보 수" value={proposalCount} onChange={e=>setProposalCount(Number(e.target.value))}>{[1,2,3].map(n=><option value={n} key={n}>{n}개</option>)}</select></label>
        {brief.knowledge.map(k=><label className="row" key={k.id}><input style={{width:'auto'}} type="checkbox" aria-label={'기획 제안 자료 '+k.title} checked={proposalSources.includes(k.id)} onChange={e=>setProposalSources(e.target.checked?[...proposalSources,k.id]:proposalSources.filter(id=>id!==k.id))}/>{k.title}</label>)}</fieldset>
        <button className="primary" disabled={!owner||busy||blocked||dirty||!proposalSources.length} onClick={()=>act(async()=>{
          const sourceIds=[...proposalSources].sort(),bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({count:proposalCount,sourceIds}))),digest=Array.from(new Uint8Array(bytes)).map(x=>x.toString(16).padStart(2,'0')).join('').slice(0,24);
          const v=await request<{run?:PreparationRun}>({action:'propose',briefId:brief.id,count:proposalCount,sourceIds,requestKey:`ideas:${brief.id}:${digest}`});
          if(!mounted.current)return;await refresh();
          if(v.run?.state!=='succeeded')throw new Error(`기획 제안 상태: ${v.run?.state??'확인 필요'}. ${v.run?.error??''} 기존 후보는 유지하고 자동 재호출하지 않습니다.`);
          setMessage('AI 콘텐츠 후보를 저장했습니다. 아래 목록에서 기획을 열고 검수·수정한 뒤 선택하세요.');
        })}>AI 콘텐츠 기획 후보 제안 · 호출 1회</button>
      </details>}
      {message&&<p role="status" className="notice">{message}</p>}
      {recovery&&<div className="notice"><p>미저장 기획 입력이 이 탭에 남아 있습니다. 다른 기기에는 전달되지 않습니다.</p><button disabled={!owner||busy} onClick={()=>{if(form&&!window.confirm('복구 사본을 열까요? 현재 입력을 따로 확인해 주세요.'))return;setForm(recovery);setRecovery(null);setMessage('입력을 복구했습니다. 서버 버전과 다르면 저장 시 충돌을 알립니다.');}}>미저장 기획 복구</button></div>}
    </section>
    {form&&<section aria-label="콘텐츠 기획 편집"><h2>{form.id?'기획 수정':'새 콘텐츠 후보'}</h2><p className="muted">기획 v{form.version} · {current?labels[current.stage]:'미저장'}{dirty?' · 미저장 변경 있음':''} · 출처 브리프 v{formBrief?.version??'확인 필요'}</p>
      <fieldset disabled={!owner||busy}><label>제목<input aria-label="기획 제목" maxLength={80} value={form.plan.title} onChange={e=>update({title:e.target.value})}/></label>
      <label>독자가 해결하려는 질문<textarea aria-label="독자 질문" maxLength={500} value={form.plan.readerQuestion} onChange={e=>update({readerQuestion:e.target.value})}/></label>
      <label>핵심 메시지·관점<textarea aria-label="핵심 메시지" maxLength={1000} value={form.plan.angle} onChange={e=>update({angle:e.target.value})}/></label>
      <label>장별 구성 또는 장면 순서<textarea aria-label="기획 구성" maxLength={3000} value={form.plan.outline} onChange={e=>update({outline:e.target.value})}/></label>
      <label>캡션·CTA·확인할 반응<textarea aria-label="캡션 지시" maxLength={1000} value={form.plan.captionNotes} onChange={e=>update({captionNotes:e.target.value})}/></label>
      <div className="row"><label>형식<select aria-label="기획 형식" value={form.plan.format} onChange={e=>update({format:e.target.value as ContentPlan['format']})}><option value="carousel">카드뉴스·캐러셀</option><option value="short_video">숏폼 영상 · 제작 연결 대기</option></select></label>
      <label>제작 수량<input aria-label="기획 제작 수량" type="number" min={1} max={3} value={form.plan.count} onChange={e=>update({count:Number(e.target.value)})}/></label>
      {form.plan.format==='carousel'&&<label>카드 장수<input aria-label="기획 카드 장수" type="number" min={2} max={8} value={form.plan.slideCount} onChange={e=>update({slideCount:Number(e.target.value)})}/></label>}</div>
      <h3>제작에 쓸 사실 자료</h3>{formBrief?.knowledge.map(k=><label key={k.id} className="row"><input style={{width:'auto'}} type="checkbox" checked={form.plan.sourceIds.includes(k.id)} onChange={e=>update({sourceIds:e.target.checked?[...form.plan.sourceIds,k.id]:form.plan.sourceIds.filter(id=>id!==k.id)})}/>{k.title}<details><summary>원문과 출처</summary><p className="whitespace-pre-wrap">{k.text}</p>{k.url&&<a href={k.url} target="_blank" rel="noreferrer">원문 확인 ↗</a>}</details></label>)}
      <p className="muted">제목·메시지·구성은 편집 지시입니다. 사실로 사용할 수 있는 자료는 위에서 선택한 출처뿐입니다.</p>
      <label>선택·보류·제외 이유<textarea aria-label="기획 판단 이유" maxLength={1000} value={form.decision} onChange={e=>edit({...form,decision:e.target.value})}/></label></fieldset>
      <div className="row"><button disabled={!owner||busy||(!form.id&&blocked)} onClick={()=>act(()=>save('candidate'))}>후보로 저장</button>
      {form.id&&<><button className="primary" disabled={!owner||busy||blocked} onClick={()=>act(()=>save('selected'))}>이 기획 선택</button><button disabled={!owner||busy} onClick={()=>act(()=>save('held'))}>보류</button><button disabled={!owner||busy} onClick={()=>act(()=>save('excluded'))}>제외</button></>}</div>
      {current?.stage==='selected'&&<div className="row mt-4"><button className="primary" disabled={!owner||busy||dirty||blocked||current.plan.format!=='carousel'||current.briefId!==brief?.id} onClick={()=>act(async()=>{
        const v=await request<{run?:{id:string;state:string;error:string}}>({action:'generate',requestKey:`campaign:${current.id}:${current.version}`,campaign:{id:current.id,version:current.version}},'/api/cora/preparation');
        if(v.run?.state!=='succeeded')throw new Error(`제작 상태: ${v.run?.state??'확인 필요'}. ${v.run?.error??''} 동일 버전은 자동 재호출하지 않습니다. 실행 이력을 확인하고 필요한 수정 후 새 버전으로 선택해 주세요.`);
        if(mounted.current)setMessage(`선택한 기획 v${current.version} 제작 ${v.run?.state==='succeeded'?'완료':'상태 확인 필요'}. 아래 결과함에서 카드와 캡션을 검수하세요.`);
      })}>선택한 버전으로 카드·캡션 만들기</button><button disabled={busy||dirty} onClick={()=>exportPlan(current)}>제작 요청 JSON 내보내기</button><a href={'/prepare?clientId='+encodeURIComponent(clientId)}>콘텐츠 결과함 열기 →</a></div>}
      {state&&state.history.length>0&&<details className="mt-4"><summary>기획 수정·판단 이력 ({state.history.length})</summary>{state.history.filter(h=>h.id===form.id).map(h=><div className="bubble" key={h.version}><b>v{h.version} · {labels[h.stage]} · {h.plan.title}</b><p>{h.updatedAt} · {h.decision||'최초 후보'}</p><p className="whitespace-pre-wrap">{h.plan.outline}</p></div>)}</details>}
    </section>}
    <section><h2>콘텐츠 후보 목록</h2><button disabled={busy} onClick={()=>act(async()=>{await refresh(form?.id);})}>기획 저장본 새로고침</button>
      {state&&!state.entries.length&&<p>저장한 후보가 없습니다. 확정 방향에서 첫 후보를 작성하세요.</p>}
      {state?.entries.map(v=><div className="bubble" key={v.id}><span className="tag">{labels[v.stage]} · v{v.version} · {v.plan.format==='carousel'?'캐러셀':'숏폼'} · {state.proposals.some(r=>Array.isArray(r.data.planIds)&&r.data.planIds.includes(v.id))?'AI 초안':'기획'}</span><h3 className="mt-3">{v.plan.title}</h3><p>{v.plan.readerQuestion}</p><p>{v.plan.angle}</p><p className="muted">{v.decision||'아직 선택하지 않음'}{v.briefId!==brief?.id?' · 이전 브리프, 새 방향으로 재기획 필요':''}</p><button disabled={busy} onClick={()=>open(v)}>기획 열기</button></div>)}
      {!!state?.proposals.length&&<details><summary>AI 기획 제안 실행 기록</summary>{state.proposals.map(r=><p key={r.id}>{r.createdAt} · {r.state==='succeeded'?'후보 저장':r.state==='failed'?'실패':r.state==='running'?'처리 중':'확인 필요'}{r.error?' · '+r.error:''}</p>)}</details>}
    </section>
  </>;
}
