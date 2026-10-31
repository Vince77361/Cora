import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/db/store';
import { codeForStatus, errorBody, type ApiErrorCode } from '@/lib/http/errors';
export const COOKIE = 'cora_session';
/** 옛 방식의 { error: '문구' }를 공용 오류 모양 { error: { code, message } }로 바꾼다(그 밖의 필드는 그대로). */
function withEnvelope(body: unknown, status: number) {
  if (status < 400 || !body || typeof body !== 'object') return body;
  const { error, ...rest } = body as { error?: unknown };
  if (typeof error !== 'string') return body;
  return { error: errorBody(codeForStatus(status), error).error, ...rest };
}
export const json = (body: unknown, status = 200) =>
  NextResponse.json(withEnvelope(body, status), {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
/** 오류 응답을 공용 모양으로 만든다. */
export const apiError = (status: number, message: string, code?: ApiErrorCode) =>
  NextResponse.json(errorBody(code ?? codeForStatus(status), message), {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
export function user(req: NextRequest) {
  return store().user(req.cookies.get(COOKIE)?.value ?? '');
}
export function sameOrigin(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  if (process.env.CORA_ORIGIN) return origin === process.env.CORA_ORIGIN;
  // Next may normalize req.url to localhost; the browser's Host is the actual target.
  try {
    const parsed = new URL(origin);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.host === req.headers.get('host');
  } catch {
    return false;
  }
}
/** max: 요청 크기 상한(기본 3MB). 사진을 여러 장 담는 영상 문서 저장만 더 크게 받는다. */
export async function body(req: Request, max = 3_000_000, tooLarge?: string) {
  if (!req.headers.get('content-type')?.includes('application/json'))
    throw new Error('JSON 요청이 필요합니다.');
  // Bound the stream itself, not just the caller-controlled Content-Length header.
  const reader = req.body?.getReader();
  if (!reader) throw new Error('요청이 비어 있습니다.');
  let total = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error(
        tooLarge ?? `사진을 줄여 주세요. 요청은 ${Math.round(max / 1_000_000)}MB 이내여야 합니다.`
      );
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// Local beta throttle. Shared/distributed rate limiting is required before public operation.
const attempts = new Map<string, { n: number; until: number }>();
export function allowAuth(req: NextRequest) {
  const key = req.headers.get('x-forwarded-for')?.split(',')[0] || 'local';
  const now = Date.now();
  for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  const a = attempts.get(key) || { n: 0, until: now + 60000 };
  a.n++;
  attempts.set(key, a);
  return a.n <= 15;
}
