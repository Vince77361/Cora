'use client';
import {useEffect,useRef,useState} from 'react';
import {savedExportKey,type SavedExportScope} from '@/lib/cora/saved-export-download';
import {FileStorageRejected,checkFileRequest,downloadStoredFile,listSavedFiles,prepareFileRequest,retainFileRequest,validFileRequest,fileDeletionRequest,validFileDeletionRequest,checkFileDeletion,deleteStoredFile,type FileDeletionRequest,type FileReceipt,type FileRequest} from '@/lib/cora/saved-file-library';
export function SavedFileLibrary({scope,blocked}: {scope:SavedExportScope;blocked:boolean}){
 const key=savedExportKey(scope),storageKey='cora-file-request:'+key,live=useRef({key,blocked});live.current={key,blocked};
 const controller=useRef<AbortController|null>(null),mounted=useRef(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[pending,setPending]=useState<FileRequest|null>(null),[list,setList]=useState<{key:string;total:number;items:FileReceipt[]}|null>(null);
 const deletionKey='cora-file-deletion:'+JSON.stringify([scope.actorId,scope.clientId,scope.projectId]);
 const [deleting,setDeleting]=useState<FileDeletionRequest|null>(null),[selection,setSelection]=useState<{key:string;file:FileReceipt}|null>(null),[confirmed,setConfirmed]=useState(false);
 const selected=selection?.key===key?selection.file:null,activeDeletion=deleting&&validFileDeletionRequest(deleting,scope)?deleting:null;
 const rememberDeletion=(r:FileDeletionRequest|null)=>{setDeleting(r);try{if(r)sessionStorage.setItem(deletionKey,JSON.stringify(r));else sessionStorage.removeItem(deletionKey);}catch{/* Keep uncertain requests in this mounted session if storage is unavailable. */}};
 const remember=(r:FileRequest|null)=>{setPending(r);try{if(r)sessionStorage.setItem(storageKey,JSON.stringify(r));else sessionStorage.removeItem(storageKey);}catch{/* In-memory request still prevents replay during this mounted session. */}};
 useEffect(()=>{mounted.current=true;setBusy(false);setMessage('');setList(null);setPending(null);setDeleting(null);setSelection(null);setConfirmed(false);try{const r=JSON.parse(sessionStorage.getItem(storageKey)??'null');if(validFileRequest(r,scope))setPending(r);const d=JSON.parse(sessionStorage.getItem(deletionKey)??'null');if(validFileDeletionRequest(d,scope))setDeleting(d);}catch{}return()=>{mounted.current=false;controller.current?.abort();controller.current=null;};},[key,deletionKey]);
 useEffect(()=>{if(blocked){controller.current?.abort();controller.current=null;setBusy(false);setMessage('');setList(null);setSelection(null);setConfirmed(false);}},[blocked]);
 async function run(action:'save'|'check'|'list'|'download'|'delete'|'check-delete',file?:FileReceipt){
  if(blocked||controller.current)return;const abort=new AbortController();controller.current=abort;setBusy(true);setMessage('');
  const current=()=>mounted.current&&live.current.key===key&&!live.current.blocked&&controller.current===abort;
  const options={current,signal:abort.signal};
  try{
   if(action==='delete'||action==='check-delete'){
    if(action==='delete'&&(!file||!confirmed||activeDeletion))return;
    const request=action==='delete'?fileDeletionRequest(scope,file!):activeDeletion;if(!request)return;
    // Preserve the identity before any POST; a lost response must not trigger a retry.
    if(action==='delete'){rememberDeletion(request);setSelection(null);setConfirmed(false);}
    const result=action==='delete'?await deleteStoredFile(scope,request,options):await checkFileDeletion(scope,request,options);
    if(!result||!current())return;setList(null);
    if(result.deleted){rememberDeletion(null);setMessage(`보관한 영상 v${request.projectVersion} 파일을 삭제했습니다. 콘텐츠와 편집 이력은 그대로입니다. 이미 받은 사본은 회수되지 않습니다.`);}
    else setMessage('현재 조회 시점에는 파일이 보관되어 있습니다. 이전 삭제 요청이 처리 중일 수 있으므로 삭제 결과를 다시 조회하세요. 삭제를 자동으로 반복하지 않습니다.');
   }else if(action==='save'){
    if(pending||activeDeletion)return;const request=await prepareFileRequest(scope,options);if(!request||!current())return;remember(request);
    const receipt=await retainFileRequest(request,options);if(!receipt||!current())return;remember(null);setList(null);setMessage(`저장본 v${receipt.projectVersion} 영상을 자료함에 보관했습니다. 파일은 아래 목록에서 받을 수 있습니다.`);
   }else if(action==='check'){
    if(!pending)return;const result=await checkFileRequest(pending,options);if(!result||!current())return;
    if(result.receipt){remember(null);setList(null);setMessage(`요청한 영상 v${result.receipt.projectVersion}이 보관되어 있습니다. 다시 만들지 않았습니다.`);}else setMessage('아직 보관 영수증이 없습니다. 진행 중인 요청이 끝난 뒤 다시 확인하세요. 자동으로 다시 만들지 않습니다.');
   }else if(action==='list'){
    setSelection(null);setConfirmed(false);setList(null);const result=await listSavedFiles(scope,options);if(result&&current())setList({key,...result});
   }else if(file){
    const delivered=await downloadStoredFile(scope,file,{...options,save:(bytes,filename)=>{const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'})),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}});
    if(delivered&&current())setMessage(`보관한 영상 v${file.projectVersion} ZIP을 브라우저에 전달했습니다. 다운로드 목록에서 확인하세요.`);
   }
  }catch(e){if(current()){if(action==='save'&&e instanceof FileStorageRejected)remember(null);if(action==='delete'&&e instanceof FileStorageRejected)rememberDeletion(null);setList(null);setMessage(e instanceof Error?e.message:'자료함을 확인하지 못했습니다.');}}
  finally{if(controller.current===abort){controller.current=null;if(mounted.current)setBusy(false);}}
 }
 const button='rounded border border-slate-300 bg-white px-3 py-2 text-slate-900 disabled:opacity-50';
 return <details className="mt-3 rounded border border-slate-300 bg-white p-3 text-slate-900"><summary>이 콘텐츠의 영상 자료함</summary><p className="mt-2 text-slate-600">저장본을 영상으로 만들어 이 Cora 서버에 보관합니다. MP4·자막·캡션 ZIP이며 무음입니다. 보관과 게시 승인은 별개입니다.</p><div className="my-2 flex flex-wrap gap-2"><button className={button} disabled={blocked||busy||!!pending||!!activeDeletion||!!selected} type="button" onClick={()=>void run('save')}>{busy?'자료함 확인 중…':`저장본 v${scope.version} 영상 만들고 보관`}</button><button className={button} disabled={blocked||busy} type="button" onClick={()=>void run('list')}>보관 파일 조회</button>{pending&&<button className={button} disabled={blocked||busy} type="button" onClick={()=>void run('check')}>보관 요청 결과 확인 · 다시 만들지 않음</button>}{activeDeletion&&<button className={button} disabled={blocked||busy} type="button" onClick={()=>void run('check-delete')}>삭제 요청 결과 확인 · 다시 삭제하지 않음</button>}</div>{pending&&<p className="text-slate-600">이 탭에서 보낸 요청의 결과를 먼저 확인해 주세요. 화면을 닫아도 서버가 처리 중일 수 있습니다.</p>}{activeDeletion&&<p className="break-all text-slate-600">삭제 요청 확인 대기: {activeDeletion.filename}. 통신 오류나 권한 변경을 삭제 완료로 판단하지 않습니다.</p>}{selected&&!blocked&&<div role="group" aria-label="보관 파일 삭제 확인" className="my-3 rounded border border-red-300 bg-red-50 p-3 text-slate-900"><p className="break-all">{selected.filename} · 보관 v{selected.projectVersion} · {selected.bytes.toLocaleString()} 바이트</p><p>이 서버에 보관한 ZIP을 삭제합니다. 콘텐츠·편집 이력·보관 영수증은 남습니다. 이미 받은 사본은 회수되지 않습니다.</p><label className="my-2 flex gap-2"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>선택한 보관 파일 삭제를 확인했습니다.</label><div className="flex flex-wrap gap-2"><button className={button} type="button" disabled={busy||!confirmed||!!activeDeletion} onClick={()=>void run('delete',selected)}>확인한 파일 삭제</button><button className={button} type="button" disabled={busy} onClick={()=>{setSelection(null);setConfirmed(false);}}>삭제 취소</button></div></div>}{message&&<p role="status">{message}</p>}{list?.key===key&&!blocked&&<div><p>보관 {list.total}개 · 최근 {list.items.length}개</p>{list.items.length===0&&<p>이 콘텐츠에 보관한 영상 파일이 없습니다.</p>}<ul className="space-y-2">{list.items.map(file=><li key={file.id} className="rounded border border-slate-200 p-2"><p>영상 파일 v{file.projectVersion} · 현재 콘텐츠 v{file.currentProjectVersion}</p><p className="break-all text-slate-600">{file.filename} · {file.bytes.toLocaleString()} 바이트 · {new Date(file.createdAt).toLocaleString()}</p><button className={button} disabled={blocked||busy} type="button" onClick={()=>void run('download',file)}>보관한 v{file.projectVersion} MP4·자막 받기</button><button className={button+' ml-2'} disabled={blocked||busy||!!activeDeletion||!!pending} type="button" onClick={()=>{setSelection({key,file});setConfirmed(false);setMessage('');}}>보관한 v{file.projectVersion} 파일 삭제…</button></li>)}</ul></div>}<p className="mt-2 text-slate-600">편집해도 보관한 파일은 당시 버전을 유지합니다. 현재 권한이 있어야 받을 수 있습니다. 소유계정 보관 한도는 100개·200MB입니다. 파일 작성자 또는 현재 소유자가 확인 후 보관 파일을 삭제할 수 있습니다. 파일 분류는 아직 지원하지 않습니다.</p></details>;
}
