import { toErrorMessage } from '@/lib/http/errors';
export interface BrandImageScope {
  actorId: string;
  clientId: string;
}
export type BrandImageItem = {
  projectId: string;
  projectVersion: number;
  title: string;
  updatedAt: string;
} & (
  | {
      status: 'available' | 'empty';
      assetCount: number;
      referenceCount: number;
      bytes: number;
      snapshotHash: string;
    }
  | { status: 'unavailable'; reason: 'too_large' | 'invalid_saved_images' }
);
export interface BrandImagePage {
  format: 'cora-brand-saved-images-v1';
  clientId: string;
  total: number;
  items: BrandImageItem[];
  nextCursor: string | null;
  search: string;
  policy: {
    originalUploadRecovered: false;
    imageDecodeQualityVerified: false;
    includesEmptyContents: true;
    unscopedCorruptRowsIncluded: false;
    frozenSnapshot: false;
    pageSize: 10;
    order: 'registration_desc';
  };
}
interface Options {
  current: () => boolean;
  signal: AbortSignal;
  fetcher?: typeof fetch;
}
const integer = (v: unknown, min: number, max: number) =>
  Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max;
function pageOf(value: unknown, scope: BrandImageScope, search: string): BrandImagePage {
  const p = value as BrandImagePage,
    fail = () => {
      throw new Error('브랜드 저장 사진 목록의 범위와 형식을 확인하지 못했습니다.');
    };
  if (
    !p ||
    p.format !== 'cora-brand-saved-images-v1' ||
    p.clientId !== scope.clientId ||
    p.search !== search ||
    !integer(p.total, 0, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(p.items) ||
    p.items.length > 10 ||
    p.items.length > p.total ||
    (p.nextCursor !== null &&
      (typeof p.nextCursor !== 'string' ||
        p.nextCursor.length > 512 ||
        !/^[A-Za-z0-9_-]+$/.test(p.nextCursor) ||
        p.items.length !== 10))
  )
    fail();
  if (
    !p.policy ||
    p.policy.originalUploadRecovered !== false ||
    p.policy.imageDecodeQualityVerified !== false ||
    p.policy.includesEmptyContents !== true ||
    p.policy.unscopedCorruptRowsIncluded !== false ||
    p.policy.frozenSnapshot !== false ||
    p.policy.pageSize !== 10 ||
    p.policy.order !== 'registration_desc'
  )
    fail();
  const ids = new Set<string>();
  for (const item of p.items) {
    if (
      !item ||
      typeof item.projectId !== 'string' ||
      !/^[A-Za-z0-9-]{1,80}$/.test(item.projectId) ||
      ids.has(item.projectId) ||
      !integer(item.projectVersion, 1, Number.MAX_SAFE_INTEGER) ||
      typeof item.title !== 'string' ||
      item.title.length > 200 ||
      typeof item.updatedAt !== 'string' ||
      item.updatedAt.length > 80 ||
      !Number.isFinite(Date.parse(item.updatedAt))
    )
      fail();
    ids.add(item.projectId);
    if (item.status === 'unavailable') {
      if (!['too_large', 'invalid_saved_images'].includes(item.reason)) fail();
    } else if (item.status === 'available' || item.status === 'empty') {
      if (
        !integer(item.assetCount, 0, 200) ||
        !integer(item.referenceCount, 0, 156) ||
        !integer(item.bytes, 0, 20_000_000) ||
        typeof item.snapshotHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(item.snapshotHash)
      )
        fail();
      if (
        item.status === 'empty'
          ? item.assetCount !== 0 || item.referenceCount !== 0 || item.bytes !== 0
          : item.assetCount < 1 || item.referenceCount < item.assetCount || item.bytes < 1
      )
        fail();
    } else fail();
  }
  return p;
}
/** Explicit metadata read only. Fresh browser identity and live screen scope are checked before display. */
export async function listBrandSavedImages(
  scope: BrandImageScope,
  options: Options,
  filter: { search?: string; cursor?: string } = {}
): Promise<BrandImagePage | null> {
  const valid = () => options.current() && !options.signal.aborted;
  if (!valid()) return null;
  const search = (filter.search ?? '').trim();
  if (search.length > 80) throw new Error('검색어는 80자 이내로 입력해 주세요.');
  const query = new URLSearchParams({
      actorId: scope.actorId,
      clientId: scope.clientId,
      format: 'brand-image-source',
      ...(search ? { search } : {}),
      ...(filter.cursor ? { cursor: filter.cursor } : {}),
    }),
    fetcher = options.fetcher ?? fetch;
  const r = await fetcher('/api/cora/production-export?' + query, {
    cache: 'no-store',
    signal: options.signal,
  });
  if (!valid()) return null;
  const value = await r.json();
  if (!valid()) return null;
  if (!r.ok)
    throw new Error(
      toErrorMessage(value, '저장 사진 목록을 확인하지 못했습니다. 처음부터 명시 조회해 주세요.')
    );
  if (r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    throw new Error('저장 사진 목록 응답이 아닙니다.');
  const page = pageOf(value, scope, search);
  const auth = await fetcher('/api/cora/session', { cache: 'no-store', signal: options.signal });
  if (!valid()) return null;
  const session = await auth.json();
  if (!valid()) return null;
  if (!auth.ok || session.user?.id !== scope.actorId)
    throw new Error('로그인 사용자가 바뀌었습니다. 이전 사진 목록을 닫았습니다.');
  return page;
}
