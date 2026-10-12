import {NextRequest} from 'next/server';
import {json,user} from '@/lib/cora/http';
import {store} from '@/lib/cora/store';
import {productionSvgFileSource,productionSvgExport,productionPngSource,productionVideoSource,productionVideoPackage} from '@/lib/cora/production-export';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(req:NextRequest){
 const u=user(req);if(!u)return json({error:'로그인이 필요합니다.'},401);
 if(req.nextUrl.searchParams.get('actorId')!==u.id)return json({error:'로그인 사용자가 바뀌었습니다.'},409);
 try{
  const raw=req.nextUrl.searchParams.get('version');
  if(!raw||!/^[1-9][0-9]*$/.test(raw))throw new Error('INVALID_EXPORT');
  const format=req.nextUrl.searchParams.get('format');
  if(format&&!['svg-check','png-source','png-check','video-source','video-check','video-package'].includes(format))throw new Error('INVALID_EXPORT');
  if(format==='svg-check'){
   const source=productionSvgFileSource(store(),u.id,req.nextUrl.searchParams.get('clientId'),req.nextUrl.searchParams.get('projectId'),Number(raw));
   return Response.json({format:'cora-saved-svg-check-v1',clientId:source.clientId,projectId:source.projectId,projectVersion:source.projectVersion,snapshotHash:source.snapshotHash},{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(format==='video-source'||format==='video-check'){
   const source=productionVideoSource(store(),u.id,req.nextUrl.searchParams.get('clientId'),req.nextUrl.searchParams.get('projectId'),Number(raw));
   return Response.json(format==='video-check'?{format:'cora-saved-video-check-v1',clientId:source.clientId,projectId:source.projectId,projectVersion:source.projectVersion,snapshotHash:source.snapshotHash}:source,{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(format==='png-source'||format==='png-check'){
   const source=productionPngSource(store(),u.id,req.nextUrl.searchParams.get('clientId'),req.nextUrl.searchParams.get('projectId'),Number(raw));
   return Response.json(format==='png-check'?{format:'cora-saved-png-check-v1',clientId:source.clientId,projectId:source.projectId,projectVersion:source.projectVersion,snapshotHash:source.snapshotHash}:source,{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  const out=(format==='video-package'?productionVideoPackage:productionSvgExport)(store(),u.id,req.nextUrl.searchParams.get('clientId'),req.nextUrl.searchParams.get('projectId'),Number(raw));
  return new Response(out.bytes.buffer as ArrayBuffer,{headers:{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="${out.filename}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e){
  const m=e instanceof Error?e.message:'INVALID_EXPORT';
  const labels:Record<string,string>={NOT_FOUND:'고객사 또는 콘텐츠를 찾을 수 없습니다.',CONFLICT:'저장 버전이 바뀌었습니다. 현재 콘텐츠를 확인한 뒤 다시 선택해 주세요.',INVALID_EXPORT:'고객사·프로젝트 ID와 저장 버전을 확인해 주세요.',EXPORT_TIMING_REQUIRED:'장면별 시간과 자막을 확인하고 저장해 주세요.',EXPORT_OVERFLOW:'카드의 글이 넘칩니다. 문안을 수정하고 저장해 주세요.',EXPORT_TOO_LARGE:'사진을 줄이고 저장한 뒤 내보내 주세요.'};
  return json({error:labels[m]??'저장 콘텐츠를 내보낼 수 없습니다.'},m==='NOT_FOUND'?404:m==='CONFLICT'?409:400);
 }
}
