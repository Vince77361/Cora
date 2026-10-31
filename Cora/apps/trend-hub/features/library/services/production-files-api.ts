import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import {
  BusyError,
  classifySavedVideoFile,
  deleteSavedVideoFile,
  retainSavedPngFile,
  retainSavedSvgFile,
  retainSavedVideoFile,
  savedVideoFileDeletionStatus,
  savedVideoFileReuse,
  savedVideoFiles,
} from '@/features/video/server';
import { deleteOrphanSavedFile, orphanSavedFiles } from './saved-file-orphans';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 저장 파일 조회(GET): 고아 파일·삭제 상태·재사용 영수증·목록 또는 보관 파일 묶음(Response). */
export function savedFilesRead(
  s: CoraStore,
  userId: string,
  q: URLSearchParams,
  freshUserId: () => string | undefined
) {
  try {
    if (q.get('actorId') !== userId) throw new Error('ACTOR_CHANGED');
    const keys = [...q.keys()];
    if (new Set(keys).size !== keys.length) throw new Error('INVALID_FILE_REQUEST');
    if (q.has('orphans')) {
      if (
        q.get('orphans') !== '1' ||
        keys.some(k => !['actorId', 'clientId', 'orphans'].includes(k))
      )
        throw new Error('INVALID_FILE_REQUEST');
      return orphanSavedFiles(s, userId, q.get('clientId'), freshUserId);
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
      return savedVideoFileDeletionStatus(
        s,
        userId,
        q.get('clientId'),
        q.get('projectId'),
        q.get('fileId'),
        q.get('sha256')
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
      return {
        receipt: savedVideoFileReuse(s, userId, {
          clientId: q.get('clientId'),
          projectId: q.get('projectId'),
          version: Number(q.get('version')),
          snapshotHash: q.get('snapshotHash'),
          requestId: q.get('requestId'),
          fileKind: q.get('fileKind') ?? undefined,
        }),
      };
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
    const out = savedVideoFiles(s, userId, q.get('clientId'), q.get('fileId') ?? undefined, {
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
    return out;
  } catch (e) {
    throw savedFilesErrors(e);
  }
}

/** 저장 파일 동작(POST): 고아 파일 삭제·분류·삭제·PNG/SVG/영상 보관. */
export async function savedFilesAct(
  s: CoraStore,
  userId: string,
  b: Body,
  freshUserId: () => string | undefined
) {
  try {
    if (b.action === 'delete-orphan-file') {
      const fresh = freshUserId();
      if (!fresh || fresh !== userId || b.actorId !== fresh)
        throw new ApiError('UNAUTHENTICATED', '로그인이 바뀌었습니다. 다시 확인해 주세요.', 401);
      return deleteOrphanSavedFile(s, fresh, b, freshUserId);
    }
    return b.action === 'classify-stored-file'
      ? classifySavedVideoFile(s, userId, b, freshUserId)
      : b.action === 'delete-stored-file'
        ? deleteSavedVideoFile(s, userId, b, freshUserId)
        : b.action === 'render-and-save-png'
          ? await retainSavedPngFile(s, userId, b, freshUserId)
          : b.action === 'save-saved-svg'
            ? await retainSavedSvgFile(s, userId, b, freshUserId)
            : await retainSavedVideoFile(s, userId, b, freshUserId);
  } catch (e) {
    throw savedFilesErrors(e);
  }
}

const labels: Record<string, string> = {
  RENDER_IMAGE_INVALID:
    '저장 사진을 온전히 읽을 수 없어 파일을 보관하지 않았습니다. 사진을 교체하고 저장해 주세요.',
  RENDER_IMAGE_LIMIT:
    '사진의 픽셀 수가 서버 변환 한도를 넘습니다. 작은 사진으로 교체하고 저장해 주세요.',
  FILE_STORAGE_LIMIT: '저장 파일 자료함 한도에 도달했습니다. 새 파일을 저장하지 않았습니다.',
  FILE_DELETED: '삭제한 보관 파일입니다. 같은 요청으로 다시 생성하지 않습니다.',
  FILE_CORRUPT: '저장 파일의 바이트 검사가 실패했습니다. 다시 생성하지 않았습니다.',
  NOT_FOUND: '고객사 또는 저장 파일을 찾을 수 없습니다.',
  CONFLICT: '현재 저장 버전 또는 요청이 다릅니다. 새로 조회해 주세요.',
};
/** 저장 파일 오류를 안내 문구와 상태로 바꾼다. 이미 ApiError면 그대로 둔다. */
export function savedFilesErrors(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const m = e instanceof Error ? e.message : '';
  const message = labels[m] ?? '저장 파일 요청에 실패했습니다. 자동으로 다시 실행하지 않습니다.';
  return e instanceof BusyError || ['CONFLICT', 'SESSION_CHANGED', 'ACTOR_CHANGED'].includes(m)
    ? new ApiError('CONFLICT', message, 409)
    : ['NOT_FOUND', 'FILE_DELETED'].includes(m)
      ? new ApiError('NOT_FOUND', message, 404)
      : new ApiError('BAD_REQUEST', message, 400);
}
