import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';
import { json, user, sameOrigin } from '@/lib/cora/http';
import { bigJson } from '@/lib/cora/video/http';
import { BusyError } from '@/lib/cora/video/lock';
import { store } from '@/lib/cora/store';
import {
  savedVideoInput,
  renderSavedVideo,
  assertSavedVideoCurrent,
} from '@/lib/cora/production-video';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await bigJson(req, 32768),
      s = store(),
      source = savedVideoInput(s, u.id, b);
    // Reading a slow request may outlive its session; recheck before spending render resources as well.
    assertSavedVideoCurrent(s, u.id, source, () => user(req)?.id);
    const out = await renderSavedVideo(source, u.id);
    const bytes = new Uint8Array(out.bytes),
      digest = createHash('sha256').update(bytes).digest('hex');
    assertSavedVideoCurrent(s, u.id, source, () => user(req)?.id);
    return new Response(bytes, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${out.filename}"`,
        'X-Cora-Video-Source': source.snapshotHash,
        'X-Cora-Package-Sha256': digest,
        'X-Cora-Package-Bytes': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : 'VIDEO_FAILED';
    const labels: Record<string, string> = {
      RENDER_IMAGE_INVALID:
        '저장 사진을 온전히 읽을 수 없어 영상을 만들지 않았습니다. 사진을 교체하고 저장해 주세요.',
      RENDER_IMAGE_LIMIT:
        '사진의 픽셀 수가 서버 변환 한도를 넘습니다. 작은 사진으로 교체하고 저장해 주세요.',
      NOT_FOUND: '고객사 또는 콘텐츠를 찾을 수 없습니다.',
      CONFLICT: '저장 내용이 바뀌었습니다. 현재 장면을 확인하고 다시 선택해 주세요.',
      ACTOR_CHANGED: '로그인 사용자가 바뀌었습니다.',
      SESSION_CHANGED: '로그인이 변경되거나 만료되었습니다.',
      INVALID_VIDEO_REQUEST: '현재 저장 장면·버전과 명시적인 영상 제작 요청을 확인해 주세요.',
      INVALID_EXPORT: '저장 프로젝트와 버전을 확인해 주세요.',
      EXPORT_TIMING_REQUIRED: '장면별 시간과 자막을 확인하고 저장해 주세요.',
      EXPORT_OVERFLOW: '장면의 글이 넘칩니다. 문안을 수정하고 저장해 주세요.',
      EXPORT_TOO_LARGE: '파일이 너무 큽니다. 사진을 줄여 저장해 주세요.',
      VIDEO_FRAME_TOO_LARGE: '영상 장면 PNG가 너무 큽니다. 사진을 줄여 저장해 주세요.',
    };
    return json(
      {
        error:
          e instanceof BusyError
            ? e.message
            : (labels[m] ?? '저장 장면 영상 제작에 실패했습니다. 자동으로 다시 실행하지 않습니다.'),
      },
      e instanceof BusyError || ['CONFLICT', 'ACTOR_CHANGED', 'SESSION_CHANGED'].includes(m)
        ? 409
        : m === 'NOT_FOUND'
          ? 404
          : 400
    );
  }
}
