import { NextRequest } from 'next/server';
import { json, user, sameOrigin } from '@/lib/http/http';
import { bigJson } from '@/features/video/server';
import { BusyError } from '@/features/video/server';
import { store } from '@/lib/db/store';
import { savedPdfInput, renderSavedPdf, assertSavedPdfCurrent } from '@/features/library/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const body = await bigJson(req, 32768),
      s = store(),
      source = savedPdfInput(s, u.id, body);
    const current = () => assertSavedPdfCurrent(s, u.id, source, () => user(req)?.id);
    const out = await renderSavedPdf(source, u.id, current);
    current();
    return new Response(out.bytes.buffer as ArrayBuffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${out.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Cora-Package-SHA256': out.sha256,
        'X-Cora-Pdf-Source': source.snapshotHash,
        'X-Cora-Pdf-Pages': String(out.pageCount),
      },
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : 'PDF_FAILED';
    const labels: Record<string, string> = {
      NOT_FOUND: '고객사 또는 콘텐츠를 찾을 수 없습니다.',
      CONFLICT: '저장 내용이 바뀌었습니다. 현재 카드를 확인하고 다시 선택해 주세요.',
      ACTOR_CHANGED: '로그인 사용자가 바뀌었습니다.',
      SESSION_CHANGED: '로그인이 변경되거나 만료되었습니다.',
      INVALID_PDF_REQUEST: '현재 저장 버전과 명시적인 PDF 만들기 요청을 확인해 주세요.',
      INVALID_EXPORT: '저장 프로젝트와 버전을 확인해 주세요.',
      EXPORT_OVERFLOW: '카드의 글이 넘칩니다. 문안을 수정하고 저장해 주세요.',
      EXPORT_TOO_LARGE: 'PDF가 너무 큽니다. 사진을 줄여 저장해 주세요.',
      RENDER_IMAGE_INVALID:
        '저장 사진을 온전히 읽을 수 없어 PDF를 만들지 않았습니다. 사진을 교체하고 저장해 주세요.',
      RENDER_IMAGE_LIMIT:
        '사진의 픽셀 수가 변환 한도를 넘습니다. 작은 사진으로 교체하고 저장해 주세요.',
    };
    return json(
      {
        error: labels[m] ?? '저장 카드 PDF 만들기에 실패했습니다. 자동으로 다시 실행하지 않습니다.',
      },
      e instanceof BusyError || ['CONFLICT', 'ACTOR_CHANGED', 'SESSION_CHANGED'].includes(m)
        ? 409
        : m === 'NOT_FOUND'
          ? 404
          : 400
    );
  }
}
