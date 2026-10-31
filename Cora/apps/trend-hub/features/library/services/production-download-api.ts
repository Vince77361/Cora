import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import {
  assertSavedDocumentCurrent,
  savedDocumentInput,
  savedDocumentPackage,
} from './production-document';
import { assertSavedPdfCurrent, renderSavedPdf, savedPdfInput } from './production-pdf';

type Body = Record<string, unknown>;
const conflictCodes = ['CONFLICT', 'ACTOR_CHANGED', 'SESSION_CHANGED'];
function mapper(labels: Record<string, string>, unknownMessage: string) {
  return (e: unknown): ApiError => {
    const m = e instanceof Error ? e.message : '';
    const message = labels[m] ?? unknownMessage;
    return conflictCodes.includes(m)
      ? new ApiError('CONFLICT', message, 409)
      : m === 'NOT_FOUND'
        ? new ApiError('NOT_FOUND', message, 404)
        : new ApiError('BAD_REQUEST', message, 400);
  };
}

/** 저장 카드 PDF 만들기. 만드는 동안 저장본·로그인이 바뀌면 건네지 않는다. */
export async function productionPdf(
  s: CoraStore,
  userId: string,
  body: Body,
  freshUserId: () => string | undefined
) {
  const source = savedPdfInput(s, userId, body);
  const current = () => assertSavedPdfCurrent(s, userId, source, freshUserId);
  const out = await renderSavedPdf(source, userId, current);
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
}
export const productionPdfErrors = mapper(
  {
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
  },
  '저장 카드 PDF 만들기에 실패했습니다. 자동으로 다시 실행하지 않습니다.'
);

/** 저장 문안 DOCX 만들기. */
export function productionDocument(
  s: CoraStore,
  userId: string,
  body: Body,
  freshUserId: () => string | undefined
) {
  const source = savedDocumentInput(s, userId, body);
  const current = () => assertSavedDocumentCurrent(s, userId, source, freshUserId);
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
}
export const productionDocumentErrors = mapper(
  {
    NOT_FOUND: '고객사 또는 콘텐츠를 찾을 수 없습니다.',
    CONFLICT: '저장 내용이 바뀌었습니다. 현재 문안을 확인하고 다시 선택해 주세요.',
    ACTOR_CHANGED: '로그인 사용자가 바뀌었습니다.',
    SESSION_CHANGED: '로그인이 변경되거나 만료되었습니다.',
    INVALID_DOCUMENT_REQUEST: '현재 저장 버전과 명시적인 문서 받기 요청을 확인해 주세요.',
    INVALID_EXPORT: '저장 프로젝트와 버전을 확인해 주세요.',
    DOCUMENT_INVALID:
      '저장 문안에 문서로 담을 수 없는 형식이나 문자가 있습니다. 원문을 확인해 주세요.',
    EXPORT_TOO_LARGE: '문서가 반출 한도를 넘습니다.',
  },
  '저장 문서를 만들 수 없습니다. 자동으로 다시 실행하지 않습니다.'
);
