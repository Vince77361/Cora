import { NextRequest } from 'next/server';
import { json, user, sameOrigin, body } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { generateText } from '@/lib/cora/gateway';
import { recordRunUsage, recordRunFailureUsage } from '@/lib/cora/usage-settlement';
import { reportAction, reportPdf } from '@/features/analytics-reports/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const fail = (e: unknown) => {
  const m = e instanceof Error ? e.message : '보고서 요청에 실패했습니다.';
  return json(
    {
      error:
        m === 'NOT_FOUND'
          ? '고객사를 찾을 수 없습니다.'
          : m === 'CALL_LIMIT'
            ? '오늘 AI 사용 한도에 도달했어요.'
            : m,
    },
    m === 'NOT_FOUND' ? 404 : m === 'CALL_LIMIT' ? 429 : 400
  );
};
/** GET ?clientId&id&pdf=1: 보고서 PDF 내려받기. */
export async function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const q = req.nextUrl.searchParams;
  if (q.get('pdf') !== '1') return json({ error: '지원하지 않는 요청입니다.' }, 400);
  try {
    const out = await reportPdf(store(), u, q.get('clientId') ?? '', q.get('id') ?? '');
    return new Response(new Uint8Array(out.bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
        'Cache-Control': 'private, no-store',
        'X-Cora-Pdf-Pages': String(out.pageCount),
      },
    });
  } catch (e) {
    return fail(e);
  }
}
/** POST: 목록·만들기·고치기·복제·삭제·숫자 만들기·AI 해석. AI 해석은 하루 한도를 먼저 잡고 사용을 기록한다. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req),
      s = store();
    return json(
      await reportAction(s, u, b, {
        generate: async prompt => {
          const run = s.reserveGeneration(u.id, null, 'AI 성과 해석', {
            report: String(b.id ?? ''),
          }).id;
          try {
            const r = await generateText(u.id, prompt);
            recordRunUsage(s, u.id, run, r);
            return r;
          } catch (e) {
            recordRunFailureUsage(s, u.id, run, e);
            throw e;
          }
        },
      })
    );
  } catch (e) {
    return fail(e);
  }
}
