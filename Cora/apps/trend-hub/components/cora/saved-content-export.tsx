'use client';
import {useEffect,useRef,useState} from 'react';
import {downloadSavedExport,savedExportKey,type SavedExportScope} from '@/lib/cora/saved-export-download';
export function SavedContentExport({actorId,clientId,projectId,version,blocked=false}:SavedExportScope&{blocked?:boolean}){
 const scope={actorId,clientId,projectId,version},key=savedExportKey(scope);
 const live=useRef({key,blocked});live.current={key,blocked};
 const controller=useRef<AbortController|null>(null),mounted=useRef(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{mounted.current=true;setBusy(false);setMessage('');return()=>{mounted.current=false;controller.current?.abort();controller.current=null;};},[key]);
 useEffect(()=>{if(blocked){controller.current?.abort();controller.current=null;setBusy(false);setMessage('');}},[blocked]);
 async function download(){
  if(blocked||controller.current)return;
  const pending=new AbortController();controller.current=pending;setBusy(true);setMessage('');
  const current=()=>mounted.current&&live.current.key===key&&!live.current.blocked&&controller.current===pending;
  try{const delivered=await downloadSavedExport(scope,{signal:pending.signal,current,save:(bytes,filename)=>{
   const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'})),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }});if(current()&&delivered)setMessage(`저장본 v${version}의 SVG·캡션 ZIP을 브라우저에 전달했습니다. 다운로드 목록에서 파일을 확인하세요.`);}
  catch(e){if(current())setMessage(e instanceof Error?e.message:'파일을 받지 못했습니다.');}
  finally{if(controller.current===pending){controller.current=null;if(mounted.current){setBusy(false);}}}
 }
 return <div className="mt-2 text-sm text-slate-900" aria-label={`저장본 v${version} 파일`}><button className="rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:cursor-not-allowed disabled:opacity-50" type="button" disabled={blocked||busy} onClick={()=>void download()}>{busy?'저장 파일 확인 중…':`저장본 v${version} SVG·캡션 받기`}</button><p className="text-slate-600">저장한 버전만 받습니다. PNG·영상·게시 승인 파일은 아닙니다.</p>{message&&<p role="status">{message}</p>}</div>;
}
