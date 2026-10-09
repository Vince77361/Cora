import {NextRequest,NextResponse} from 'next/server';
import {user,json} from '@/lib/cora/http';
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
  const v=detailed?executionDetail(store(),u.id,params.get('clientId')??'',params.get('id')??''):executionHistory(store(),u.id,params.get('clientId')??'',{before:params.get('before')??undefined,state:params.get('state')??undefined,id:params.get('id')??undefined});
  if(params.get('download')==='1')return new NextResponse(JSON.stringify({format:detailed?'cora-execution-detail-v1':'cora-production-executions-v1',...v},null,2),{headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="cora-executions.json"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  return json(v);
 }catch(e){const m=e instanceof Error?e.message:'';return json({error:m==='NOT_FOUND'?'고객사 또는 실행을 찾을 수 없습니다.':'실행 상태와 이전 기록 위치를 확인해 주세요.'},m==='NOT_FOUND'?404:400);}
}
