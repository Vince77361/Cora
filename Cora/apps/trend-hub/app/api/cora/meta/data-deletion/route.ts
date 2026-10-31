// Meta 데이터 삭제 요청 콜백(11/1). Meta 앱 설정 'Data Deletion Request URL'에 이 주소를 넣는다.
// Meta 서버가 로그인 없이 form으로 signed_request를 보낸다: 앱 시크릿으로 서명을 확인한 뒤에만 지운다.
import { store } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { handleMetaDeletion, igConfig, parseSignedRequest } from '@/features/publishing/server';
import { trackingOf } from '@/features/tracking/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 외부(Meta)가 보내는 요청이라 같은 출처 확인은 끄고, 서명으로 확인한다.
export const POST = defineRoute({
  auth: 'none',
  csrf: false,
  handler: async ({ req }) => {
    const form = await req.formData().catch(() => null),
      signed = String(form?.get('signed_request') ?? '');
    const p = parseSignedRequest(signed, igConfig().secret);
    if (!p) throw new ApiError('BAD_REQUEST', 'invalid signed_request', 400);
    const s = store(),
      r = handleMetaDeletion(s, p.user_id, {
        removeTracking: id => trackingOf(s).removeConnectionsByIgUser(id),
      });
    const origin = process.env.CORA_ORIGIN || req.nextUrl.origin;
    return { url: `${origin}/data-deletion?code=${r.code}`, confirmation_code: r.code };
  },
});
