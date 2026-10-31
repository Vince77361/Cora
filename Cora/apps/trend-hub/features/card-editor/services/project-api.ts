import type { CoraStore } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { imageBytes } from '@/features/brands/server';
import { cardThumbnail } from './card-thumbnail';
import { validateDraft } from '../utils/model';
import { savedLogoLayout } from '../utils/saved-logo-layout';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;
const notFound = () => new ApiError('NOT_FOUND', '작업을 찾을 수 없습니다.', 404);

export type ProjectQuery = {
  thumb?: string;
  image?: string;
  format?: string;
  actorId?: string;
  clientId?: string;
  version?: string;
  snapshotHash?: string;
  /** 같은 이름이 여러 번 온 쿼리를 걸러내는 데 쓰는 원본 키 목록. */
  keys: string[];
};

/** 저장본 한 건을 읽는다. 그림·사진 파일(Response)이거나 JSON 데이터. */
export async function projectRead(
  s: CoraStore,
  userId: string,
  id: string,
  q: ProjectQuery,
  stillSignedIn: () => boolean
) {
  // 결과 3열 카드의 그림: 저장본 첫 장(열 수 있는 콘텐츠만).
  if (q.thumb === '1') {
    const p = s.getAccessible(userId, id);
    if (!p) throw notFound();
    try {
      return new Response(new Uint8Array(await cardThumbnail(p.id + ':' + p.version, p)), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' },
      });
    } catch {
      throw new ApiError('INTERNAL', '그림을 만들지 못했습니다.', 500);
    }
  }
  // D121: 카드 사진 한 장의 파일(열 수 있는 콘텐츠만).
  if (q.image !== undefined) {
    const p = s.getAccessible(userId, id),
      img = p?.slides[Number(q.image)]?.image,
      file = img ? imageBytes(img) : null;
    if (!file) throw new ApiError('NOT_FOUND', '사진을 찾을 수 없습니다.', 404);
    return new Response(new Uint8Array(file.bytes), {
      headers: { 'Content-Type': file.type, 'Cache-Control': 'private, max-age=300' },
    });
  }
  if (q.format !== 'logo-layout') {
    const p = s.getAccessible(userId, id);
    if (!p) throw notFound();
    return { project: p };
  }
  const allowed = ['format', 'actorId', 'clientId', 'version', 'snapshotHash'];
  if (
    q.keys.some(k => !allowed.includes(k)) ||
    allowed.some(k => q.keys.filter(x => x === k).length !== 1) ||
    q.actorId !== userId
  )
    throw new Error('INVALID_LOGO_LAYOUT');
  if (!/^[1-9][0-9]*$/.test(q.version ?? '')) throw new Error('INVALID_LOGO_LAYOUT');
  return savedLogoLayout(
    s,
    userId,
    id,
    q.clientId || null,
    Number(q.version),
    q.snapshotHash!,
    stillSignedIn
  );
}

/** 저장(PUT). 버전이 다르면 CONFLICT. */
export function projectSave(
  s: CoraStore,
  userId: string,
  id: string,
  b: Body,
  stillSignedIn: () => boolean
) {
  if (!Number.isInteger(b.version))
    throw new ApiError('VALIDATION_FAILED', '저장 버전이 필요합니다.', 400);
  if (!stillSignedIn())
    throw new ApiError('UNAUTHENTICATED', '현재 로그인으로 다시 확인해 주세요.', 401);
  const p = s.saveAccessible(userId, validateDraft(b), id, b.version, stillSignedIn);
  if (!p) throw notFound();
  return { project: s.getAccessible(userId, id) ?? p };
}

export function projectRemove(s: CoraStore, userId: string, id: string, b: Body) {
  if (!Number.isInteger(b.version))
    throw new ApiError('VALIDATION_FAILED', '저장 버전이 필요합니다.', 400);
  if (!s.delete(userId, id, b.version)) throw notFound();
  return { deleted: true };
}
