"use client";
import {Note} from './note';
import {useEffect,useState} from 'react';
import type {AccessibleClient} from '@/lib/cora/clients';
import {brandFields,validateManualMemory,type ManualMemory,type BrandField} from '@/lib/cora/brand-review-model';
type Source={id:string;title:string;text:string;url:string};
const blank:ManualMemory={sourceId:'',field:'voice',quote:'',value:''};
export function BrandSourceDraft({actorId,client,sources,disabled,onSave}:{actorId:string;client:AccessibleClient;sources:Source[];disabled:boolean;onSave:(v:ManualMemory)=>Promise<void>}){
 const [draft,setDraft]=useState<ManualMemory>(blank),[ready,setReady]=useState(false),[cacheError,setCacheError]=useState(false);
 const key=`cora-brand-source:${actorId}:${client.id}`,source=sources.find(x=>x.id===draft.sourceId);
 useEffect(()=>{setReady(false);setDraft(blank);try{const raw=sessionStorage.getItem(key);if(raw)setDraft(validateManualMemory(JSON.parse(raw),'profile'));setCacheError(false);}catch{setCacheError(true);}setReady(true);},[key]);
 useEffect(()=>{if(!ready)return;try{sessionStorage.setItem(key,JSON.stringify(draft));setCacheError(false);}catch{setCacheError(true);}},[key,ready,draft]);
 useEffect(()=>{const warn=(e:BeforeUnloadEvent)=>{if(cacheError&&(draft.quote||draft.value)){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[cacheError,draft]);
 const valid=!!source&&draft.quote.trim().length>=5&&source.text.includes(draft.quote)&&!!draft.value.trim()&&(draft.field!=='accent'||/^#[a-f0-9]{6}$/i.test(draft.value.trim()));
 return <details className="action-disclosure"><summary>AI 없이 저장된 자료에서 브랜드 후보 직접 만들기</summary><p>선택한 자료의 정확한 원문을 인용하고 기억할 규칙을 직접 작성하세요. 후보 저장 → 검토·수정 → 선택 반영을 거칩니다. AI 호출·자동 적용은 없습니다. 자료의 글자 수는 사실성이나 문체 품질을 보장하지 않습니다.</p>
 {cacheError&&<p role="status" className="notice">자료 기반 후보 입력을 이 탭에 보관하지 못했습니다. 원문 인용과 규칙을 따로 복사하세요.</p>}
 {!sources.length&&<p>운영 방향에서 브랜드 자료를 저장하고 선택해 주세요.</p>}
 <fieldset disabled={!ready||disabled}><label>저장하고 선택한 자료<select aria-label="브랜드 후보의 자료 원문" value={draft.sourceId} onChange={e=>setDraft({...draft,sourceId:e.target.value})}><option value="">자료를 선택하세요</option>{sources.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
 {source?<blockquote style={{whiteSpace:'pre-wrap'}}>{source.text}</blockquote>:draft.sourceId&&<p role="status">이전에 고른 자료가 현재 선택 목록에 없습니다. 입력은 보존했습니다.</p>}
 <label>정리할 브랜드 항목<select aria-label="자료에서 정리할 브랜드 항목" value={draft.field} onChange={e=>setDraft({...draft,field:e.target.value as BrandField})}>{Object.entries(brandFields).map(([field,v])=><option key={field} value={field}>{v.label}</option>)}</select></label>
 <p>현재 규칙: {client[draft.field]||'입력 없음'}</p>
 <label>원문에 있는 정확한 인용<textarea aria-label="자료 기반 브랜드 원문 인용" maxLength={700} value={draft.quote} onChange={e=>setDraft({...draft,quote:e.target.value})}/></label>
 {source&&draft.quote&&!source.text.includes(draft.quote)&&<p role="status">선택한 자료에 정확히 있는 문장을 인용하세요.</p>}
 <label>검토할 전체 값<textarea aria-label="자료 기반 브랜드 후보 값" maxLength={brandFields[draft.field].max} value={draft.value} onChange={e=>setDraft({...draft,value:e.target.value})}/></label>
 <p>선택 반영하면 항목 전체를 대체합니다. 유지할 기존 규칙을 포함하고, 색상은 #RRGGBB로 입력하세요.</p>
 <button disabled={!valid} onClick={()=>void onSave(draft)}>자료에서 직접 작성한 브랜드 후보 저장</button></fieldset>
 <Note><p>이 입력은 같은 브라우저 탭의 임시 사본입니다. 저장한 후보는 서버의 제안 이력에서 확인하세요. 저장 실패 시 입력을 유지하며 자동 재전송하지 않습니다.</p></Note></details>;
}
