import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { savedMaterialAssets, savedMaterialText } from '@/features/brands/server';
import { brandImageAssets, productionImageAssets } from './production-image-assets';
import { productionDocumentSource } from './production-document';
import {
  productionPngSource,
  productionSvgExport,
  productionSvgFileSource,
  productionVideoPackage,
  productionVideoSource,
} from './production-export';

/** 저장 콘텐츠 반출 조회(GET). 형식별로 검사 결과·원본 요약·묶음 파일(Response)을 돌려준다. */
export function productionExportRead(s: CoraStore, userId: string, query: URLSearchParams) {
  const materialFormat = query.get('format');
  if (
    materialFormat === 'material-list' ||
    materialFormat === 'material-source' ||
    materialFormat === 'material-text'
  ) {
    const allowed =
      materialFormat === 'material-list'
        ? ['actorId', 'clientId', 'format', 'search', 'cursor']
        : ['actorId', 'clientId', 'format', 'kind', 'materialId', 'snapshotHash'];
    if (
      [...query.keys()].some(k => !allowed.includes(k)) ||
      allowed.some(k => query.getAll(k).length > 1)
    )
      throw new Error('INVALID_EXPORT');
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    if (materialFormat === 'material-list')
      return Response.json(
        savedMaterialAssets(s, userId, query.get('clientId'), {
          ...(query.has('search') ? { search: query.get('search') } : {}),
          ...(query.has('cursor') ? { cursor: query.get('cursor') } : {}),
        }),
        { headers }
      );
    const out = savedMaterialText(
      s,
      userId,
      query.get('clientId'),
      query.get('kind'),
      query.get('materialId'),
      query.get('snapshotHash')
    );
    if (materialFormat === 'material-source') return Response.json(out.source, { headers });
    return new Response(Uint8Array.from(out.bytes).buffer, {
      headers: {
        ...headers,
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${out.filename}"`,
        'X-Cora-Material-Snapshot': out.source.snapshotHash!,
        'X-Cora-Package-SHA256': out.source.textSha256!,
      },
    });
  }
  if (query.get('format') === 'brand-image-source') {
    if (query.has('projectId') || query.has('version')) throw new Error('INVALID_EXPORT');

    return Response.json(
      brandImageAssets(s, userId, query.get('clientId'), {
        ...(query.has('cursor') ? { cursor: query.get('cursor') } : {}),
        ...(query.has('search') ? { search: query.get('search') } : {}),
      }),
      { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }
  const raw = query.get('version');
  if (!raw || !/^[1-9][0-9]*$/.test(raw)) throw new Error('INVALID_EXPORT');
  const format = query.get('format');
  if (
    format &&
    ![
      'document-check',
      'image-source',
      'image-check',
      'image-package',
      'svg-check',
      'png-source',
      'png-check',
      'video-source',
      'video-check',
      'video-package',
    ].includes(format)
  )
    throw new Error('INVALID_EXPORT');
  if (format === 'image-source' || format === 'image-check' || format === 'image-package') {
    const out = productionImageAssets(
      s,
      userId,
      query.get('clientId'),
      query.get('projectId'),
      Number(raw),
      format === 'image-package'
    );
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    if (format === 'image-package')
      return new Response(out.bytes!.buffer as ArrayBuffer, {
        headers: {
          ...headers,
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${out.filename}"`,
          'X-Cora-Image-Snapshot': out.source.snapshotHash,
          'X-Cora-Package-SHA256': createHash('sha256').update(out.bytes!).digest('hex'),
        },
      });
    return Response.json(
      format === 'image-check'
        ? {
            format: 'cora-saved-image-check-v1',
            clientId: out.source.clientId,
            projectId: out.source.projectId,
            projectVersion: out.source.projectVersion,
            snapshotHash: out.source.snapshotHash,
          }
        : out.source,
      { headers }
    );
  }
  if (format === 'document-check') {
    const allowed = ['actorId', 'clientId', 'projectId', 'version', 'format'];
    if (
      [...query.keys()].some(k => !allowed.includes(k)) ||
      allowed.some(k => query.getAll(k).length > 1)
    )
      throw new Error('INVALID_EXPORT');
    const source = productionDocumentSource(
      s,
      userId,
      query.get('clientId'),
      query.get('projectId'),
      Number(raw)
    );
    return Response.json(
      {
        format: 'cora-saved-document-check-v1',
        clientId: source.clientId,
        projectId: source.projectId,
        projectVersion: source.projectVersion,
        snapshotHash: source.snapshotHash,
        cardCount: source.slides.length,
      },
      { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }
  if (format === 'svg-check') {
    const source = productionSvgFileSource(
      s,
      userId,
      query.get('clientId'),
      query.get('projectId'),
      Number(raw)
    );
    return Response.json(
      {
        format: 'cora-saved-svg-check-v1',
        clientId: source.clientId,
        projectId: source.projectId,
        projectVersion: source.projectVersion,
        snapshotHash: source.snapshotHash,
      },
      { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }
  if (format === 'video-source' || format === 'video-check') {
    const source = productionVideoSource(
      s,
      userId,
      query.get('clientId'),
      query.get('projectId'),
      Number(raw)
    );
    return Response.json(
      format === 'video-check'
        ? {
            format: 'cora-saved-video-check-v1',
            clientId: source.clientId,
            projectId: source.projectId,
            projectVersion: source.projectVersion,
            snapshotHash: source.snapshotHash,
          }
        : source,
      { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }
  if (format === 'png-source' || format === 'png-check') {
    const source = productionPngSource(
      s,
      userId,
      query.get('clientId'),
      query.get('projectId'),
      Number(raw)
    );
    return Response.json(
      format === 'png-check'
        ? {
            format: 'cora-saved-png-check-v1',
            clientId: source.clientId,
            projectId: source.projectId,
            projectVersion: source.projectVersion,
            snapshotHash: source.snapshotHash,
          }
        : source,
      { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }
  const out = (format === 'video-package' ? productionVideoPackage : productionSvgExport)(
    s,
    userId,
    query.get('clientId'),
    query.get('projectId'),
    Number(raw)
  );
  const hash = createHash('sha256').update(out.bytes).digest('hex');
  return new Response(new Uint8Array(out.bytes).buffer, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${out.filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(!format
        ? {
            'X-Cora-SVG-Source': hash,
            'X-Cora-Package-SHA256': hash,
            'X-Cora-Package-Bytes': String(out.bytes.byteLength),
          }
        : {}),
    },
  });
}

const exportLabels: Record<string, string> = {
  MATERIAL_INVALID: '저장 자료가 손상되어 반출할 수 없습니다. 원래 자료를 확인해 주세요.',
  MATERIAL_LIMIT: '저장 자료의 기술 한도를 확인해 주세요.',
  DOCUMENT_INVALID: '저장 문안의 형식과 문서에 담을 수 없는 문자를 확인해 주세요.',
  EXPORT_IMAGE_INVALID: '저장 사진의 형식과 바이트를 확인해 주세요.',
  EXPORT_IMAGES_EMPTY: '이 저장 버전에 포함된 사진·로고가 없습니다.',
  NOT_FOUND: '고객사 또는 콘텐츠를 찾을 수 없습니다.',
  CONFLICT: '저장 버전이 바뀌었습니다. 현재 콘텐츠를 확인한 뒤 다시 선택해 주세요.',
  INVALID_EXPORT: '고객사·프로젝트 ID와 저장 버전을 확인해 주세요.',
  EXPORT_TIMING_REQUIRED: '장면별 시간과 자막을 확인하고 저장해 주세요.',
  EXPORT_OVERFLOW: '카드의 글이 넘칩니다. 문안을 수정하고 저장해 주세요.',
  EXPORT_TOO_LARGE: '사진을 줄이고 저장한 뒤 내보내 주세요.',
};
/** 반출 조회 오류를 안내 문구와 상태로 바꾼다(모르는 오류는 일반 문구). */
export function productionExportErrors(e: unknown): ApiError {
  const m = e instanceof Error ? e.message : 'INVALID_EXPORT';
  const message = exportLabels[m] ?? '저장 콘텐츠를 내보낼 수 없습니다.';
  return m === 'NOT_FOUND'
    ? new ApiError('NOT_FOUND', message, 404)
    : m === 'CONFLICT'
      ? new ApiError('CONFLICT', message, 409)
      : new ApiError('BAD_REQUEST', message, 400);
}
