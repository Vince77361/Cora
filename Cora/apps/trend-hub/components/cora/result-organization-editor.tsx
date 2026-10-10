'use client';
import {useEffect,useState} from 'react';
import {validateOrganization,type ResultOrganization} from '@/lib/cora/result-organization';
export function ResultOrganizationEditor({title,version,currentVersion,organization,folder,tags,onChange,recoveryStatus,recoveryProblem,onCheckpoint,onSave,onCancel}:{title:string;version:number;currentVersion:number;organization:ResultOrganization;folder:string;tags:string;onChange:(folder:string,tags:string)=>void;recoveryStatus:string;recoveryProblem:string;onCheckpoint:()=>Promise<void>;onSave:(value:ResultOrganization)=>Promise<void>;onCancel:()=>void}){
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 const dirty=folder!==organization.folder||tags!==organization.tags.join('\n');
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(dirty||saving){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler);},[dirty,saving]);
 return <form aria-label="결과 분류 편집" className="mb-4 grid gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4" onSubmit={async e=>{e.preventDefault();if(saving)return;setError('');setSaving(true);try{await onSave(validateOrganization({folder,tags:tags.split('\n').filter(t=>t.trim())}));onCancel();}catch(e){setError(e instanceof Error?e.message:'분류를 저장하지 못했습니다.');}finally{setSaving(false);}}}>
 <b>{title} · 후보 v{version} 분류</b>
 {currentVersion!==version&&<p role="status">복구 입력의 기준은 v{version}, 현재 후보는 v{currentVersion}입니다. 최신 분류를 덮어쓰지 않습니다. 입력을 보관한 뒤 취소하고 최신 후보부터 다시 편집하세요.</p>}
 <label className="grid gap-1">폴더 이름<input aria-label="결과 폴더 이름" maxLength={80} value={folder} disabled={saving} onChange={e=>onChange(e.target.value,tags)}/></label>
 <label className="grid gap-1">태그 · 한 줄에 하나, 최대 8개<textarea aria-label="결과 태그" maxLength={2000} value={tags} disabled={saving} onChange={e=>onChange(folder,e.target.value)}/></label>
 <p className="text-xs">폴더를 비우면 미분류로 저장합니다. 태그·폴더는 대소문자를 구분합니다. 콘텐츠·브랜드 기억·승인 상태는 바꾸지 않습니다. 복구용 보관은 정식 분류 저장과 별개입니다. 입력 취소는 편집창을 닫으며 이미 보관된 복구 사본은 유지합니다.</p>
 <p role="status">{recoveryStatus||'변경한 입력은 서버 복구함에 보관합니다. 보관 표시를 확인한 뒤 새로고침하세요.'}</p>
 {recoveryProblem&&<p role="alert">{recoveryProblem}</p>}
 {error&&<p role="alert">{error} 입력은 유지됩니다. 다른 곳에서 수정된 경우 취소 후 목록을 새로고침해 현재 분류를 확인하세요.</p>}
 <div className="flex flex-wrap gap-2"><button className="primary" disabled={saving}>분류 저장</button><button type="button" disabled={saving} onClick={async()=>{setSaving(true);setError('');try{await onCheckpoint();}catch(e){setError(e instanceof Error?e.message:'초안 보관에 실패했습니다.');}finally{setSaving(false);}}}>지금 분류 초안 보관</button><button type="button" disabled={saving} onClick={onCancel}>입력 취소</button></div>
 </form>;
}
