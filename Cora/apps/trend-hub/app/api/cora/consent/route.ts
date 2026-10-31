// 작업 17: 내 동의 상태 읽기와 동의하기.
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/http/http';
import { store } from '@/lib/db/store';
import { consentModule } from '@/features/auth/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  return json({ consent: consentModule(store()).status(u.id) });
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req);
    if (b.agree !== true || typeof b.version !== 'string')
      throw new Error('이용약관과 개인정보처리방침에 모두 동의해 주세요.');
    return json({ consent: consentModule(store()).agree(u.id, b.version) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : '동의를 저장하지 못했습니다.' }, 400);
  }
}
