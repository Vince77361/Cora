import {NextRequest} from 'next/server';
import {body,json,sameOrigin,user} from '@/lib/cora/http';
import {store} from '@/lib/cora/store';
import {generateText} from '@/lib/cora/gateway';
import {strategyState,strategyAction,proposeStrategy} from '@/lib/cora/strategy';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=180;
function fail(e:unknown){const m=e instanceof Error?e.message:'요청 실패';return json({error:m==='NOT_FOUND'?'고객사를 찾을 수 없습니다.':m==='CONFLICT'?'다른 곳에서 수정되었습니다. 입력을 보존하고 최신 버전을 확인해 주세요.':m==='STALE_CONTEXT'?'생성 중 운영 방향이나 권한이 바뀌어 제안을 적용하지 않았습니다.':m},m==='NOT_FOUND'?404:['CONFLICT','STALE_CONTEXT'].includes(m)?409:400);}
export function GET(req:NextRequest){const u=user(req);if(!u)return json({error:'로그인이 필요합니다.'},401);if(req.nextUrl.searchParams.get('actorId')!==u.id)return json({error:'로그인 사용자가 바뀌었습니다.'},409);try{return json(strategyState(store(),u.id,req.nextUrl.searchParams.get('clientId')??''));}catch(e){return fail(e);}}
export async function POST(req:NextRequest){if(!sameOrigin(req))return json({error:'허용되지 않은 요청입니다.'},403);const u=user(req);if(!u)return json({error:'로그인이 필요합니다.'},401);try{const b=await body(req);if(b.actorId!==u.id)return json({error:'로그인 사용자가 바뀌었습니다.'},409);if(typeof b.clientId!=='string')throw new Error('고객사를 선택해 주세요.');return json(b.action==='propose'?await proposeStrategy(store(),u.id,b.clientId,b,(owner,prompt)=>generateText(owner,prompt,'json')):strategyAction(store(),u.id,b.clientId,b));}catch(e){return fail(e);}}
