import {NextRequest} from 'next/server';
import {json,user} from '@/lib/cora/http';
import {store} from '@/lib/cora/store';
export const runtime='nodejs';export const dynamic='force-dynamic';
// Own account only. Browser-supplied owner/client IDs never select another ledger.
export function GET(req:NextRequest){
 const u=user(req);if(!u)return json({error:'로그인이 필요합니다.'},401);
 const actor=req.nextUrl.searchParams.get('actorId');if(actor&&actor!==u.id)return json({error:'로그인 사용자가 바뀌었습니다.'},409);
 return json({budget:store().moneyBudget(u.id),scope:'own-account',note:'서버 설정 원화 예약액입니다. 공급사 청구액·환율·실사용 정산이나 실제 과금 상한을 검증한 값이 아닙니다. 실패·중단·비용 미확인도 예약을 유지합니다.'});
}
