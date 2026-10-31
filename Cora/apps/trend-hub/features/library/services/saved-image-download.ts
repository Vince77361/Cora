import { savedExportUrl, type SavedExportScope } from './saved-export-download';
export interface SavedImageSource {
  format: 'cora-saved-image-assets-v1';
  clientId: string;
  projectId: string;
  projectVersion: number;
  snapshotHash: string;
  assets: {
    name: string;
    mime: string;
    bytes: number;
    sha256: string;
    references: {
      slideId: string;
      slideIndex: number;
      slot: 'photo' | 'image' | 'logo';
      layerId?: string;
      hidden: boolean;
    }[];
  }[];
  policy: {
    originalUploadRecovered: false;
    rendered: false;
    publishing: false;
    hosted: false;
    includesHiddenLayers: true;
    imageDecodeQualityVerified: false;
  };
}
interface Options {
  current: () => boolean;
  signal: AbortSignal;
  fetcher?: typeof fetch;
  expectedSnapshotHash?: string;
}
const hashPattern = /^[a-f0-9]{64}$/;
function sourceOf(v: unknown, s: SavedExportScope): SavedImageSource {
  const p = v as SavedImageSource,
    fail = () => {
      throw new Error('저장 사진 목록의 버전과 형식을 확인하지 못했습니다.');
    };
  if (
    !p ||
    p.format !== 'cora-saved-image-assets-v1' ||
    p.clientId !== s.clientId ||
    p.projectId !== s.projectId ||
    p.projectVersion !== s.version ||
    typeof p.snapshotHash !== 'string' ||
    !hashPattern.test(p.snapshotHash) ||
    !Array.isArray(p.assets) ||
    p.assets.length > 200
  )
    fail();
  if (
    !p.policy ||
    p.policy.originalUploadRecovered !== false ||
    p.policy.rendered !== false ||
    p.policy.publishing !== false ||
    p.policy.hosted !== false ||
    p.policy.includesHiddenLayers !== true ||
    p.policy.imageDecodeQualityVerified !== false
  )
    fail();
  let total = 0;
  const names = new Set<string>();
  for (const a of p.assets) {
    const ext =
      a?.mime === 'image/png'
        ? 'png'
        : a?.mime === 'image/jpeg'
          ? 'jpg'
          : a?.mime === 'image/webp'
            ? 'webp'
            : null;
    if (
      !ext ||
      typeof a.name !== 'string' ||
      !new RegExp('^images/image-[0-9]{3}\\.' + ext + '$').test(a.name) ||
      names.has(a.name) ||
      !Number.isSafeInteger(a.bytes) ||
      a.bytes < 1 ||
      typeof a.sha256 !== 'string' ||
      !hashPattern.test(a.sha256) ||
      !Array.isArray(a.references) ||
      !a.references.length ||
      a.references.length > 156
    )
      fail();
    names.add(a.name);
    total += a.bytes;
    for (const r of a.references)
      if (
        !r ||
        typeof r.slideId !== 'string' ||
        r.slideId.length > 200 ||
        !Number.isSafeInteger(r.slideIndex) ||
        r.slideIndex < 1 ||
        r.slideIndex > 12 ||
        !['photo', 'image', 'logo'].includes(r.slot) ||
        typeof r.hidden !== 'boolean' ||
        (r.layerId !== undefined && (typeof r.layerId !== 'string' || r.layerId.length > 200))
      )
        fail();
  }
  if (total > 20_000_000) fail();
  return p;
}
function context(s: SavedExportScope, o: Options) {
  const valid = () => o.current() && !o.signal.aborted,
    fetcher = o.fetcher ?? fetch,
    base = savedExportUrl(s);
  async function read(format: string) {
    const r = await fetcher(base + '&format=' + format, { cache: 'no-store', signal: o.signal });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(typeof v?.error === 'string' ? v.error : '저장 사진을 확인하지 못했습니다.');
    if (r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      throw new Error('저장 사진 응답이 아닙니다.');
    return v;
  }
  async function session() {
    const r = await fetcher('/api/cora/session', { cache: 'no-store', signal: o.signal });
    if (!valid()) return false;
    const v = await r.json();
    if (!valid()) return false;
    if (!r.ok || v.user?.id !== s.actorId)
      throw new Error('로그인 사용자가 바뀌었습니다. 사진을 전달하지 않았습니다.');
    return true;
  }
  async function check(hash: string) {
    const v = await read('image-check');
    if (!valid()) return false;
    if (
      !v ||
      v.format !== 'cora-saved-image-check-v1' ||
      v.clientId !== s.clientId ||
      v.projectId !== s.projectId ||
      v.projectVersion !== s.version ||
      v.snapshotHash !== hash
    )
      throw new Error('저장 사진이 바뀌었습니다. 목록을 다시 확인해 주세요.');
    return true;
  }
  return {
    valid,
    fetcher: (input: RequestInfo | URL, init?: RequestInit) => fetcher(input, init),
    base,
    read,
    session,
    check,
  };
}
/** Only explicit user inspection; late metadata never appears under a changed screen/account. */
export async function inspectSavedImages(
  s: SavedExportScope,
  o: Options
): Promise<SavedImageSource | null> {
  if (!o.current() || o.signal.aborted) return null;
  const c = context(s, o),
    v = await c.read('image-source');
  if (!c.valid()) return null;
  const p = sourceOf(v, s);
  if (o.expectedSnapshotHash !== undefined && p.snapshotHash !== o.expectedSnapshotHash)
    throw new Error(
      '사진 목록을 조회한 뒤 저장 사진이 바뀌었습니다. 브랜드 목록을 다시 조회해 주세요.'
    );
  if (!(await c.session()) || !c.valid()) return null;
  return p;
}
/** Declared package hash and asset snapshot are checked before final rights and fresh browser session. */
export async function downloadSavedImages(
  s: SavedExportScope,
  source: SavedImageSource,
  o: Options & { save: (bytes: ArrayBuffer, filename: string) => void }
) {
  if (!o.current() || o.signal.aborted) return false;
  sourceOf(source, s);
  if (!source.assets.length) throw new Error('이 저장 버전에 포함된 사진·로고가 없습니다.');
  if (!globalThis.crypto?.subtle)
    throw new Error(
      '이 주소에서는 파일 바이트 검사를 사용할 수 없습니다. localhost 또는 HTTPS에서 다시 확인해 주세요.'
    );
  const c = context(s, o);
  if (!(await c.check(source.snapshotHash)) || !c.valid()) return false;
  const r = await c.fetcher(c.base + '&format=image-package', {
    cache: 'no-store',
    signal: o.signal,
  });
  if (!c.valid()) return false;
  if (!r.ok) {
    const v = await r.json().catch(() => null);
    if (!c.valid()) return false;
    throw new Error(
      typeof v?.error === 'string'
        ? v.error
        : '저장 사진 파일을 받지 못했습니다. 자동으로 다시 실행하지 않습니다.'
    );
  }
  const filename = `cora-${s.projectId}-v${s.version}-images.zip`,
    expected = r.headers.get('X-Cora-Package-SHA256');
  if (
    r.headers.get('content-type')?.split(';')[0].trim() !== 'application/zip' ||
    r.headers.get('content-disposition') !== `attachment; filename="${filename}"` ||
    r.headers.get('X-Cora-Image-Snapshot') !== source.snapshotHash ||
    !expected ||
    !hashPattern.test(expected)
  )
    throw new Error('저장 사진 ZIP의 버전과 바이트 정보를 확인하지 못했습니다.');
  const bytes = await r.arrayBuffer();
  if (!c.valid()) return false;
  const magic = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  if (
    bytes.byteLength > 20_000_000 ||
    magic.length !== 4 ||
    magic[0] !== 80 ||
    magic[1] !== 75 ||
    magic[2] !== 3 ||
    magic[3] !== 4
  )
    throw new Error('저장 사진 ZIP 파일을 확인하지 못했습니다.');
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map(x => x.toString(16).padStart(2, '0'))
    .join('');
  if (!c.valid()) return false;
  if (actual !== expected)
    throw new Error('사진 ZIP 바이트가 일치하지 않습니다. 파일을 전달하지 않았습니다.');
  if (!(await c.check(source.snapshotHash)) || !c.valid() || !(await c.session()) || !c.valid())
    return false;
  o.save(bytes, filename);
  return true;
}
