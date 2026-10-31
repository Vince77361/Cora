import { NextRequest } from 'next/server';
import { json, user, sameOrigin } from '@/lib/cora/http';
import { bigJson } from '@/lib/cora/video/http';
import { store } from '@/lib/cora/store';
import {
  savedDocumentInput,
  savedDocumentPackage,
  assertSavedDocumentCurrent,
} from '@/lib/cora/production-document';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const body = await bigJson(req, 32768),
      s = store(),
      source = savedDocumentInput(s, u.id, body);
    const current = () => assertSavedDocumentCurrent(s, u.id, source, () => user(req)?.id);
    current();
    const out = savedDocumentPackage(source);
    current();
    return new Response(Uint8Array.from(out.bytes).buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${out.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Cora-Package-SHA256': out.sha256,
        'X-Cora-Document-Source': source.snapshotHash,
        'X-Cora-Document-Cards': String(out.cardCount),
      },
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : 'DOCUMENT_FAILED';
    const labels: Record<string, string> = {
      NOT_FOUND: '고객사 또는 콘텐츠를 찾을 수 없습니다.',
      CONFLICT: '저장 내용이 바뀌었습니다. 현재 문안을 확인하고 다시 선택해 주세요.',
      ACTOR_CHANGED: '로그인 사용자가 바뀌었습니다.',
      SESSION_CHANGED: '로그인이 변경되거나 만료되었습니다.',
      INVALID_DOCUMENT_REQUEST: '현재 저장 버전과 명시적인 문서 받기 요청을 확인해 주세요.',
      INVALID_EXPORT: '저장 프로젝트와 버전을 확인해 주세요.',
      DOCUMENT_INVALID:
        '저장 문안에 문서로 담을 수 없는 형식이나 문자가 있습니다. 원문을 확인해 주세요.',
      EXPORT_TOO_LARGE: '문서가 반출 한도를 넘습니다.',
    };
    return json(
      { error: labels[m] ?? '저장 문서를 만들 수 없습니다. 자동으로 다시 실행하지 않습니다.' },
      ['CONFLICT', 'ACTOR_CHANGED', 'SESSION_CHANGED'].includes(m)
        ? 409
        : m === 'NOT_FOUND'
          ? 404
          : 400
    );
  }
}
