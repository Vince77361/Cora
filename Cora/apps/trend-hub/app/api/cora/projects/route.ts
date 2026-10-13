import { NextRequest } from 'next/server';
import { store } from '@/lib/cora/store';
import { validateDraft } from '@/lib/cora/model';
import { json, user, sameOrigin, body } from '@/lib/cora/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) { const u = user(req); return u ? json({ projects: [...store().list(u.id),...store().sharedProjects(u.id)] }) : json({ error: '로그인이 필요합니다.' }, 401); }
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req); if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try { const input=await body(req);if(user(req)?.id!==u.id)return json({error:'현재 로그인으로 다시 확인해 주세요.'},401);return json({ project: store().saveNewAccessible(u.id, validateDraft(input),()=>user(req)?.id===u.id) }, 201); }
  catch(e){const message=e instanceof Error?e.message:'저장 실패';return json({error:message==='UNAUTHORIZED'?'현재 로그인으로 다시 확인해 주세요.':message==='NOT_FOUND'?'고객사를 찾을 수 없습니다.':message},message==='UNAUTHORIZED'?401:message==='NOT_FOUND'?404:400);}
}
