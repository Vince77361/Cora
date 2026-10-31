import { store } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { user as sessionUser } from '@/lib/http/http';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { z } from 'zod';
import { reviewVideo } from '@/features/video/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const unknownFailure = '검토 영상 요청을 확인하지 못했습니다. 자동으로 다시 실행하지 않습니다.';
const table: Record<string, [ApiError['code'], number, string]> = {
  NOT_FOUND: ['NOT_FOUND', 404, '이 검토 버전의 보관 영상이 없거나 접근할 수 없습니다.'],
  FILE_CORRUPT: [
    'BAD_REQUEST',
    400,
    '보관 영상의 바이트와 저장 장면을 확인하지 못했습니다. 새로 만들지 않았습니다.',
  ],
  EXPORT_TIMING_REQUIRED: [
    'BAD_REQUEST',
    400,
    '이 검토 버전에는 저장한 장면 시간·자막 설정이 없습니다.',
  ],
  CONFLICT: [
    'CONFLICT',
    409,
    '검토 버전 또는 보관 파일이 다릅니다. 명시적으로 다시 조회해 주세요.',
  ],
  SESSION_CHANGED: ['CONFLICT', 409, unknownFailure],
};
export const GET = defineRoute({
  auth: 'required',
  input: z.looseObject({ actorId: z.string({ error: '로그인 사용자가 바뀌었습니다.' }) }),
  mapError: e => {
    const hit = e instanceof Error ? table[e.message] : undefined;
    return hit
      ? new ApiError(hit[0], hit[2], hit[1])
      : new ApiError('BAD_REQUEST', unknownFailure, 400);
  },
  handler: async ({ input, user, req }) => {
    assertSameActor(input.actorId, user);
    const q = req.nextUrl.searchParams;
    const keys = [...q.keys()];
    if (new Set(keys).size !== keys.length || !q.get('version')?.match(/^[1-9][0-9]*$/))
      throw new Error('INVALID_REVIEW_VIDEO');
    const b = Object.fromEntries(q);
    const out = reviewVideo(
      store(),
      user.id,
      { ...b, version: Number(b.version) },
      () => sessionUser(req)?.id
    );
    if (!('bytes' in out) || !out.bytes || !out.sha256) return out;
    return new Response(new Uint8Array(out.bytes).buffer, {
      headers: {
        'Content-Type': b.format === 'mp4' ? 'video/mp4' : 'application/zip',
        'Content-Disposition': `${b.format === 'mp4' ? 'inline' : 'attachment'}; filename="${out.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Cora-File-SHA256': out.sha256,
      },
    });
  },
});
