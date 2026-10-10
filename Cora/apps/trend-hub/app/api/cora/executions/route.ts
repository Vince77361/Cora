import {NextRequest,NextResponse} from 'next/server';
import {user,json,body,sameOrigin} from '@/lib/cora/http';
import {stopExecution} from '@/lib/cora/execution-stop';
import {store} from '@/lib/cora/store';
import {executionHistory} from '@/lib/cora/executions';
import {executionDetail} from '@/lib/cora/execution-detail';
export const runtime='nodejs';export const dynamic='force-dynamic';
export function GET(req:NextRequest){
 const u=user(req);if(!u)return json({error:'로그인이 필요합니다.'},401);
 if(req.nextUrl.searchParams.get('actorId')!==u.id)return json({error:'로그인 사용자가 바뀌었습니다.'},409);
 try{
  const params=req.nextUrl.searchParams;
  const detailed=params.get('detail')==='1';
  const v=detailed?executionDetail(store(),u.id,params.get('clientId')??'',params.get('id')??''):executionHistory(store(),u.id,params.get('clientId')??'',{before:params.get('before')??undefined,state:params.get('state')??undefined,id:params.get('id')??undefined,kind:params.get('kind')??undefined,q:params.get('q')??undefined});
  if(params.get('download')==='1')return new NextResponse(JSON.stringify({format:detailed?'cora-execution-detail-v1':'cora-production-executions-v1',...v},null,2),{headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="cora-executions.json"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  return json(v);
 }catch(e){const m=e instanceof Error?e.message:'';return json({error:m==='NOT_FOUND'?'고객사 또는 실행을 찾을 수 없습니다.':'검색 조건·실행 상태·이전 기록 위치를 확인해 주세요.'},m==='NOT_FOUND'?404:400);}
}
export async function POST(req:NextRequest){
 if(!sameOrigin(req))return json({error:'허용되지 않은 요청입니다.'},403);
 const u=user(req);if(!u)return json({error:'로그인이 필요합니다.'},401);
 try{
  const b=await body(req);if(b?.actorId!==u.id)return json({error:'로그인 사용자가 바뀌었습니다.'},409);
  return json(stopExecution(store(),u.id,b));
 }catch(e){
  const m=e instanceof Error?e.message:'';
  const messages:Record<string,string>={NOT_FOUND:'고객사 또는 실행을 찾을 수 없습니다.',OWNER_REQUIRED:'고객사 소유자만 결과 반영을 중지할 수 있습니다.',CONFLICT:'이미 처리 상태가 바뀌었습니다. 실행 상태를 새로고침하세요.'};
  return json({error:messages[m]??'대상 실행과 결과 반영 중지 확인을 다시 검토해 주세요.'},m==='NOT_FOUND'?404:m==='OWNER_REQUIRED'?403:m==='CONFLICT'?409:400);
 }
}
