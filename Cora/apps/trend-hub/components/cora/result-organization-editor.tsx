'use client';
import {useEffect,useState} from 'react';
import {validateOrganization,type ResultOrganization} from '@/lib/cora/result-organization';
export function ResultOrganizationEditor({title,version,organization,onSave,onCancel}:{title:string;version:number;organization:ResultOrganization;onSave:(value:ResultOrganization)=>Promise<void>;onCancel:()=>void}){
 const [folder,setFolder]=useState(organization.folder),[tags,setTags]=useState(organization.tags.join('\n')),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const dirty=folder!==organization.folder||tags!==organization.tags.join('\n');
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(dirty||saving){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler);},[dirty,saving]);
 return <form aria-label="결과 분류 편집" className="mb-4 grid gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4" onSubmit={async e=>{e.preventDefault();if(saving)return;setError('');setSaving(true);try{await onSave(validateOrganization({folder,tags:tags.split('\n').filter(t=>t.trim())}));onCancel();}catch(e){setError(e instanceof Error?e.message:'분류를 저장하지 못했습니다.');}finally{setSaving(false);}}}>
 <b>{title} · 후보 v{version} 분류</b>
 <label className="grid gap-1">폴더 이름<input aria-label="결과 폴더 이름" maxLength={80} value={folder} disabled={saving} onChange={e=>setFolder(e.target.value)}/></label>
 <label className="grid gap-1">태그 · 한 줄에 하나, 최대 8개<textarea aria-label="결과 태그" value={tags} disabled={saving} onChange={e=>setTags(e.target.value)}/></label>
 <p className="text-xs">폴더를 비우면 미분류로 저장합니다. 태그·폴더는 대소문자를 구분합니다. 콘텐츠·브랜드 기억·승인 상태는 바꾸지 않습니다. 이 입력은 서버 초안 복구 대상이 아니며 저장하거나 취소한 뒤 다른 작업을 이어가세요.</p>
 {error&&<p role="alert">{error} 입력은 유지됩니다. 다른 곳에서 수정된 경우 취소 후 목록을 새로고침해 현재 분류를 확인하세요.</p>}
 <div className="flex gap-2"><button className="primary" disabled={saving}>분류 저장</button><button type="button" disabled={saving} onClick={onCancel}>입력 취소</button></div>
 </form>;
}
