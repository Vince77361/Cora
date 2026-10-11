export interface SavedExportScope {actorId:string;clientId:string;projectId:string;version:number}
export const savedExportKey=(s:SavedExportScope)=>[s.actorId,s.clientId,s.projectId,s.version].join(':');
export function savedExportUrl(s:SavedExportScope){
 if(![s.actorId,s.clientId,s.projectId].every(v=>/^[a-zA-Z0-9-]{1,80}$/.test(v))||!Number.isSafeInteger(s.version)||s.version<1)throw new Error('저장한 콘텐츠와 버전을 먼저 확인해 주세요.');
 return '/api/cora/production-export?'+new URLSearchParams({...s,version:String(s.version)});
}
/** Only an explicit click calls this. A changed screen or session cannot deliver a late file. */
export async function downloadSavedExport(s:SavedExportScope,{current,save,signal,fetcher=fetch}:{current:()=>boolean;save:(bytes:ArrayBuffer,filename:string)=>void;signal:AbortSignal;fetcher?:typeof fetch}){
 const valid=()=>current()&&!signal.aborted;
 if(!valid())return false;
 const r=await fetcher(savedExportUrl(s),{cache:'no-store',signal});
 if(!valid())return false;
 if(!r.ok){const v=await r.json().catch(()=>null);if(!valid())return false;throw new Error(typeof v?.error==='string'?v.error:'저장 파일을 받지 못했습니다. 현재 콘텐츠를 새로 확인해 주세요.');}
 const filename=`cora-${s.projectId}-v${s.version}-svg.zip`;
 if(r.headers.get('content-type')?.split(';')[0].trim()!=='application/zip'||r.headers.get('content-disposition')!==`attachment; filename="${filename}"`)throw new Error('저장 버전의 ZIP 응답이 아닙니다. 파일을 전달하지 않았습니다.');
 const bytes=await r.arrayBuffer();if(!valid())return false;
 const magic=new Uint8Array(bytes,0,Math.min(4,bytes.byteLength));
 if(bytes.byteLength>21_000_000||magic.length!==4||magic[0]!==80||magic[1]!==75||magic[2]!==3||magic[3]!==4)throw new Error('ZIP 파일 응답을 확인하지 못했습니다. 파일을 전달하지 않았습니다.');
 const session=await fetcher('/api/cora/session',{cache:'no-store',signal}),auth=await session.json();
 if(!valid())return false;
 if(!session.ok||auth.user?.id!==s.actorId)throw new Error('로그인 사용자가 바뀌었습니다. 파일을 전달하지 않았습니다.');
 save(bytes,filename);return true;
}
