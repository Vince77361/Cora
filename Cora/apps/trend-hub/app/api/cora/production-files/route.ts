import { NextRequest } from 'next/server';
import { json, user, sameOrigin } from '@/lib/cora/http';
import { bigJson } from '@/lib/cora/video/http';
import { BusyError } from '@/lib/cora/video/lock';
import { store } from '@/lib/cora/store';
import { orphanSavedFiles, deleteOrphanSavedFile } from '@/lib/cora/saved-file-orphans';
import {
  retainSavedPngFile,
  retainSavedSvgFile,
  retainSavedVideoFile,
  savedVideoFiles,
  savedVideoFileReuse,
  deleteSavedVideoFile,
  savedVideoFileDeletionStatus,
  classifySavedVideoFile,
} from '@/lib/cora/saved-video-files';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function failure(e: unknown) {
  const m = e instanceof Error ? e.message : '';
  return json(
    {
      error:
        m === 'RENDER_IMAGE_INVALID'
          ? '저장 사진을 온전히 읽을 수 없어 파일을 보관하지 않았습니다. 사진을 교체하고 저장해 주세요.'
          : m === 'RENDER_IMAGE_LIMIT'
            ? '사진의 픽셀 수가 서버 변환 한도를 넘습니다. 작은 사진으로 교체하고 저장해 주세요.'
            : m === 'FILE_STORAGE_LIMIT'
              ? '저장 파일 자료함 한도에 도달했습니다. 새 파일을 저장하지 않았습니다.'
              : m === 'FILE_DELETED'
                ? '삭제한 보관 파일입니다. 같은 요청으로 다시 생성하지 않습니다.'
                : m === 'FILE_CORRUPT'
                  ? '저장 파일의 바이트 검사가 실패했습니다. 다시 생성하지 않았습니다.'
                  : m === 'NOT_FOUND'
                    ? '고객사 또는 저장 파일을 찾을 수 없습니다.'
                    : m === 'CONFLICT'
                      ? '현재 저장 버전 또는 요청이 다릅니다. 새로 조회해 주세요.'
                      : '저장 파일 요청에 실패했습니다. 자동으로 다시 실행하지 않습니다.',
    },
    e instanceof BusyError || ['CONFLICT', 'SESSION_CHANGED', 'ACTOR_CHANGED'].includes(m)
      ? 409
      : ['NOT_FOUND', 'FILE_DELETED'].includes(m)
        ? 404
        : 400
  );
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await bigJson(req, 32768);
    if (b.action === 'delete-orphan-file') {
      const fresh = user(req);
      if (!fresh || fresh.id !== u.id || b.actorId !== fresh.id)
        return json({ error: '로그인이 바뀌었습니다. 다시 확인해 주세요.' }, 401);
      return json(deleteOrphanSavedFile(store(), fresh.id, b, () => user(req)?.id));
    }
    return json(
      b.action === 'classify-stored-file'
        ? classifySavedVideoFile(store(), u.id, b, () => user(req)?.id)
        : b.action === 'delete-stored-file'
          ? deleteSavedVideoFile(store(), u.id, b, () => user(req)?.id)
          : b.action === 'render-and-save-png'
            ? await retainSavedPngFile(store(), u.id, b, () => user(req)?.id)
            : b.action === 'save-saved-svg'
              ? await retainSavedSvgFile(store(), u.id, b, () => user(req)?.id)
              : await retainSavedVideoFile(store(), u.id, b, () => user(req)?.id)
    );
  } catch (e) {
    return failure(e);
  }
}
export async function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const q = req.nextUrl.searchParams;
    if (q.get('actorId') !== u.id) throw new Error('ACTOR_CHANGED');
    const keys = [...q.keys()];
    if (new Set(keys).size !== keys.length) throw new Error('INVALID_FILE_REQUEST');
    if (q.has('orphans')) {
      if (
        q.get('orphans') !== '1' ||
        keys.some(k => !['actorId', 'clientId', 'orphans'].includes(k))
      )
        throw new Error('INVALID_FILE_REQUEST');
      return json(orphanSavedFiles(store(), u.id, q.get('clientId'), () => user(req)?.id));
    }
    if (q.has('deletionStatus')) {
      if (
        q.get('deletionStatus') !== '1' ||
        keys.some(
          k =>
            !['actorId', 'clientId', 'projectId', 'fileId', 'sha256', 'deletionStatus'].includes(k)
        )
      )
        throw new Error('INVALID_FILE_REQUEST');
      return json(
        savedVideoFileDeletionStatus(
          store(),
          u.id,
          q.get('clientId'),
          q.get('projectId'),
          q.get('fileId'),
          q.get('sha256')
        )
      );
    }
    if (q.has('requestId')) {
      if (
        keys.some(
          k =>
            ![
              'actorId',
              'clientId',
              'projectId',
              'version',
              'snapshotHash',
              'requestId',
              'fileKind',
            ].includes(k)
        ) ||
        !q.get('version')?.match(/^[1-9][0-9]*$/) ||
        !Number.isSafeInteger(Number(q.get('version'))) ||
        !q.get('snapshotHash')?.match(/^[a-f0-9]{64}$/)
      )
        throw new Error('INVALID_FILE_REQUEST');
      return json({
        receipt: savedVideoFileReuse(store(), u.id, {
          clientId: q.get('clientId'),
          projectId: q.get('projectId'),
          version: Number(q.get('version')),
          snapshotHash: q.get('snapshotHash'),
          requestId: q.get('requestId'),
          fileKind: q.get('fileKind') ?? undefined,
        }),
      });
    }
    if (
      keys.some(
        k =>
          ![
            'actorId',
            'clientId',
            'fileId',
            'projectId',
            'metadata',
            'folder',
            'tag',
            'fileKind',
            'search',
          ].includes(k)
      ) ||
      (q.has('metadata') && (q.get('metadata') !== '1' || !q.has('fileId')))
    )
      throw new Error('INVALID_FILE_REQUEST');
    const out = savedVideoFiles(store(), u.id, q.get('clientId'), q.get('fileId') ?? undefined, {
      metadata: q.get('metadata') === '1',
      projectId: q.get('projectId') ?? undefined,
      folder: q.get('folder') ?? undefined,
      tag: q.get('tag') ?? undefined,
      fileKind: q.get('fileKind') ?? undefined,
      search: q.get('search') ?? undefined,
    });
    if ('bytes' in out && out.bytes && out.receipt)
      return new Response(new Uint8Array(out.bytes).buffer, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${out.receipt.filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Cora-File-SHA256': out.receipt.sha256,
        },
      });
    return json(out);
  } catch (e) {
    return failure(e);
  }
}
