import { NextRequest } from 'next/server';
import { json, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { reviewVideo } from '@/lib/cora/review-video';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  const q = req.nextUrl.searchParams;
  if (q.get('actorId') !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
  try {
    const keys = [...q.keys()];
    if (new Set(keys).size !== keys.length || !q.get('version')?.match(/^[1-9][0-9]*$/))
      throw new Error('INVALID_REVIEW_VIDEO');
    const b = Object.fromEntries(q);
    const out = reviewVideo(
      store(),
      u.id,
      { ...b, version: Number(b.version) },
      () => user(req)?.id
    );
    if (!('bytes' in out) || !out.bytes || !out.sha256) return json(out);
    return new Response(new Uint8Array(out.bytes).buffer, {
      headers: {
        'Content-Type': b.format === 'mp4' ? 'video/mp4' : 'application/zip',
        'Content-Disposition': `${b.format === 'mp4' ? 'inline' : 'attachment'}; filename="${out.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Cora-File-SHA256': out.sha256,
      },
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    return json(
      {
        error:
          m === 'NOT_FOUND'
            ? '이 검토 버전의 보관 영상이 없거나 접근할 수 없습니다.'
            : m === 'FILE_CORRUPT'
              ? '보관 영상의 바이트와 저장 장면을 확인하지 못했습니다. 새로 만들지 않았습니다.'
              : m === 'EXPORT_TIMING_REQUIRED'
                ? '이 검토 버전에는 저장한 장면 시간·자막 설정이 없습니다.'
                : m === 'CONFLICT'
                  ? '검토 버전 또는 보관 파일이 다릅니다. 명시적으로 다시 조회해 주세요.'
                  : '검토 영상 요청을 확인하지 못했습니다. 자동으로 다시 실행하지 않습니다.',
      },
      ['CONFLICT', 'SESSION_CHANGED'].includes(m) ? 409 : m === 'NOT_FOUND' ? 404 : 400
    );
  }
}
