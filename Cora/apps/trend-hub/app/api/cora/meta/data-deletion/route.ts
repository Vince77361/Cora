// Meta 데이터 삭제 요청 콜백(11/1). Meta 앱 설정 'Data Deletion Request URL'에 이 주소를 넣는다.
// Meta 서버가 로그인 없이 form으로 signed_request를 보낸다: 앱 시크릿으로 서명을 확인한 뒤에만 지운다.
import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/cora/store';
import { igConfig } from '@/lib/cora/instagram-connect';
import { parseSignedRequest, handleMetaDeletion } from '@/lib/cora/meta-data-deletion';
import { trackingOf } from '@/features/creator-tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null),
    signed = String(form?.get('signed_request') ?? '');
  const p = parseSignedRequest(signed, igConfig().secret);
  if (!p) return NextResponse.json({ error: 'invalid signed_request' }, { status: 400 });
  const s = store(),
    r = handleMetaDeletion(s, p.user_id, {
      removeTracking: id => trackingOf(s).removeConnectionsByIgUser(id),
    });
  const origin = process.env.CORA_ORIGIN || req.nextUrl.origin;
  return NextResponse.json({
    url: `${origin}/data-deletion?code=${r.code}`,
    confirmation_code: r.code,
  });
}
