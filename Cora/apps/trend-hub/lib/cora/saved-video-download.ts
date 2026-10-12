import {savedExportUrl,type SavedExportScope} from './saved-export-download';

interface VideoCheck {format:'cora-saved-video-check-v1';clientId:string;projectId:string;projectVersion:number;snapshotHash:string}
function checkOf(v:unknown,s:SavedExportScope):VideoCheck{
 const p=v as VideoCheck;
 if(!p||p.format!=='cora-saved-video-check-v1'||p.clientId!==s.clientId||p.projectId!==s.projectId||p.projectVersion!==s.version||typeof p.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(p.snapshotHash))throw new Error('저장 영상의 버전과 장면을 확인하지 못했습니다.');
 return p;
}
/** Explicit saved-scene render only. The browser rechecks its current session after receiving all bytes. */
export async function downloadSavedVideo(s:SavedExportScope,{current,save,signal,fetcher=fetch}:{current:()=>boolean;save:(bytes:ArrayBuffer,filename:string)=>void;signal:AbortSignal;fetcher?:typeof fetch}){
 const valid=()=>current()&&!signal.aborted;if(!valid())return false;
 const url=savedExportUrl(s)+'&format=video-check';
 async function check(){
  const r=await fetcher(url,{cache:'no-store',signal});if(!valid())return null;
  const v=await r.json();if(!valid())return null;
  if(!r.ok)throw new Error(typeof v?.error==='string'?v.error:'저장한 장면을 다시 확인해 주세요.');
  if(r.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw new Error('저장 영상 응답이 아닙니다.');
  return checkOf(v,s);
 }
 const source=await check();if(!source||!valid())return false;
 const r=await fetcher('/api/cora/production-video',{method:'POST',cache:'no-store',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({...s,action:'render-saved-scenes',confirm:true,snapshotHash:source.snapshotHash})});
 if(!valid())return false;
 if(!r.ok){const v=await r.json().catch(()=>null);if(!valid())return false;throw new Error(typeof v?.error==='string'?v.error:'저장 영상 제작에 실패했습니다. 자동으로 다시 실행하지 않습니다.');}
 const filename=`cora-${s.projectId}-v${s.version}-video.zip`;
 if(r.headers.get('content-type')?.split(';')[0].trim()!=='application/zip'||r.headers.get('content-disposition')!==`attachment; filename="${filename}"`)throw new Error('저장 버전의 영상 ZIP 응답이 아닙니다.');
 const bytes=await r.arrayBuffer();if(!valid())return false;
 const magic=new Uint8Array(bytes,0,Math.min(4,bytes.byteLength));
 if(bytes.byteLength>20_000_000||magic.length!==4||magic[0]!==80||magic[1]!==75||magic[2]!==3||magic[3]!==4)throw new Error('영상 ZIP 파일을 확인하지 못했습니다.');
 const latest=await check();if(!latest||!valid())return false;
 if(latest.snapshotHash!==source.snapshotHash)throw new Error('저장 장면이 바뀌었습니다. 파일을 전달하지 않았습니다.');
 const session=await fetcher('/api/cora/session',{cache:'no-store',signal});if(!valid())return false;
 const auth=await session.json();if(!valid())return false;
 if(!session.ok||auth.user?.id!==s.actorId)throw new Error('로그인 사용자가 바뀌었습니다. 파일을 전달하지 않았습니다.');
 save(bytes,filename);return true;
}
