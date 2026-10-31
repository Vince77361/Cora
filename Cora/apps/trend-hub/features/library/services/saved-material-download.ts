import type { MaterialAsset } from '@/features/brands/server';
export type MaterialScope = { actorId: string; clientId: string };
export type MaterialPage = {
  format: 'cora-saved-material-list-v1';
  clientId: string;
  search: string;
  total: number;
  items: MaterialAsset[];
  unavailableModules: string[];
  snapshotHash: string;
  nextCursor: string | null;
  policy: Policy;
};
type Policy = {
  originalUploadRecovered: false;
  includesStoredTextOnly: true;
  externalFetch: false;
  approvalVerified: false;
  factualityVerified: false;
};
export type MaterialSource = MaterialAsset & {
  format: 'cora-saved-material-text-v1';
  clientId: string;
  text: string;
  policy: Policy;
};
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
const hashPattern = /^[a-f0-9]{64}$/,
  integer = (v: unknown, min: number, max: number) =>
    Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max;
function policy(p: Policy) {
  if (
    !p ||
    p.originalUploadRecovered !== false ||
    p.includesStoredTextOnly !== true ||
    p.externalFetch !== false ||
    p.approvalVerified !== false ||
    p.factualityVerified !== false
  )
    throw new Error('저장 자료의 계약을 확인하지 못했습니다.');
}
function validUrl(v: unknown, max: number) {
  if (v === '') return true;
  if (typeof v !== 'string' || v.length > max) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}
function itemOf(v: MaterialAsset) {
  const fail = () => {
    throw new Error('저장 자료의 범위와 형식을 확인하지 못했습니다.');
  };
  if (
    !v ||
    !['knowledge', 'weekly'].includes(v.kind) ||
    typeof v.id !== 'string' ||
    !v.id.trim() ||
    v.id.length > 80 ||
    /[\u0000-\u001f]/.test(v.id) ||
    typeof v.title !== 'string' ||
    v.title.length > 200
  )
    fail();
  if (v.status === 'unavailable') {
    if (
      [
        v.profileVersion,
        v.updatedAt,
        v.url,
        v.origin,
        v.enabled,
        v.truncated,
        v.publishedOn,
        v.textBytes,
        v.textSha256,
        v.snapshotHash,
      ].some(x => x !== null)
    )
      fail();
    return;
  }
  if (
    v.status !== 'available' ||
    !validUrl(v.url, v.kind === 'knowledge' ? 1000 : 1500) ||
    typeof v.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(v.updatedAt)) ||
    !integer(v.textBytes, 1, 80000) ||
    !v.textSha256 ||
    !hashPattern.test(v.textSha256) ||
    !v.snapshotHash ||
    !hashPattern.test(v.snapshotHash)
  )
    fail();
  if (v.kind === 'knowledge') {
    if (
      !integer(v.profileVersion, 1, Number.MAX_SAFE_INTEGER) ||
      typeof v.enabled !== 'boolean' ||
      v.publishedOn !== null
    )
      fail();
    if (v.origin !== null) {
      const o = v.origin!;
      if (
        !['url', 'text_file', 'pdf', 'docx', 'pptx'].includes(o.kind) ||
        typeof o.name !== 'string' ||
        o.name.length > 160 ||
        typeof o.importedAt !== 'string' ||
        !Number.isFinite(Date.parse(o.importedAt)) ||
        typeof o.truncated !== 'boolean' ||
        v.truncated !== o.truncated
      )
        fail();
    } else if (v.truncated !== null) fail();
  } else if (
    v.profileVersion !== null ||
    v.enabled !== null ||
    v.origin !== null ||
    typeof v.truncated !== 'boolean' ||
    typeof v.publishedOn !== 'string' ||
    (v.publishedOn !== '' &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(v.publishedOn) || !Number.isFinite(Date.parse(v.publishedOn))))
  )
    fail();
}
function context(s: MaterialScope, o: Options) {
  const valid = () => o.current() && !o.signal.aborted,
    fetcher = o.fetcher ?? fetch;
  const url = (params: Record<string, string>) =>
    '/api/cora/production-export?' +
    new URLSearchParams({ actorId: s.actorId, clientId: s.clientId, ...params });
  async function read(params: Record<string, string>) {
    const r = await fetcher(url(params), { cache: 'no-store', signal: o.signal });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(
        typeof v?.error === 'string'
          ? v.error
          : '저장 자료를 확인하지 못했습니다. 자동으로 다시 요청하지 않습니다.'
      );
    if (r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      throw new Error('저장 자료 응답이 아닙니다.');
    return v;
  }
  async function session() {
    const r = await fetcher('/api/cora/session', { cache: 'no-store', signal: o.signal });
    if (!valid()) return false;
    const v = await r.json();
    if (!valid()) return false;
    if (!r.ok || v.user?.id !== s.actorId)
      throw new Error('로그인 사용자가 바뀌었습니다. 이전 자료를 닫았습니다.');
    return true;
  }
  return {
    valid,
    url,
    read,
    session,
    fetcher: (input: RequestInfo | URL, init?: RequestInit) => fetcher(input, init),
  };
}
async function sha(bytes: ArrayBufferLike) {
  if (!globalThis.crypto?.subtle)
    throw new Error(
      '이 주소에서는 자료 바이트 검사를 사용할 수 없습니다. localhost 또는 HTTPS에서 확인해 주세요.'
    );
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        Uint8Array.from(new Uint8Array(bytes)).buffer as ArrayBuffer
      )
    )
  )
    .map(v => v.toString(16).padStart(2, '0'))
    .join('');
}
const selection = (item: MaterialAsset, format = 'material-source') => ({
  format,
  kind: item.kind,
  materialId: item.id,
  snapshotHash: item.snapshotHash!,
});
async function sourceOf(v: MaterialSource, s: MaterialScope, item: MaterialAsset) {
  itemOf(v);
  policy(v?.policy);
  if (
    v.format !== 'cora-saved-material-text-v1' ||
    v.clientId !== s.clientId ||
    v.status !== 'available' ||
    item.status !== 'available' ||
    Object.keys(item).some(
      k =>
        JSON.stringify(v[k as keyof MaterialAsset]) !==
        JSON.stringify(item[k as keyof MaterialAsset])
    ) ||
    typeof v.text !== 'string' ||
    !v.text.trim() ||
    v.text.length > (v.kind === 'knowledge' ? 6000 : 20000)
  )
    throw new Error('저장 자료가 바뀌었습니다. 목록을 처음부터 다시 조회해 주세요.');
  const bytes = new TextEncoder().encode(v.text);
  if (bytes.length !== v.textBytes || (await sha(bytes.buffer)) !== v.textSha256)
    throw new Error('저장 자료 원문의 바이트가 일치하지 않습니다.');
  return v;
}
export async function listSavedMaterials(
  s: MaterialScope,
  o: Options,
  filter: { search?: string; cursor?: string } = {}
): Promise<MaterialPage | null> {
  const c = context(s, o);
  if (!c.valid()) return null;
  const search = (filter.search ?? '').trim();
  if (search.length > 80) throw new Error('검색어는 80자 이내로 입력해 주세요.');
  const p = (await c.read({
    format: 'material-list',
    ...(search ? { search } : {}),
    ...(filter.cursor ? { cursor: filter.cursor } : {}),
  })) as MaterialPage;
  if (!c.valid()) return null;
  if (
    !p ||
    p.format !== 'cora-saved-material-list-v1' ||
    p.clientId !== s.clientId ||
    p.search !== search ||
    !integer(p.total, 0, 120) ||
    !Array.isArray(p.items) ||
    p.items.length > 20 ||
    p.items.length > p.total ||
    !hashPattern.test(p.snapshotHash) ||
    !Array.isArray(p.unavailableModules) ||
    p.unavailableModules.some(v => v !== 'knowledge') ||
    (p.nextCursor !== null &&
      (typeof p.nextCursor !== 'string' ||
        p.nextCursor.length > 512 ||
        !/^[A-Za-z0-9_-]+$/.test(p.nextCursor) ||
        p.items.length !== 20))
  )
    throw new Error('저장 자료 목록의 범위와 형식을 확인하지 못했습니다.');
  policy(p.policy);
  const ids = new Set<string>();
  for (const item of p.items) {
    itemOf(item);
    const id = item.kind + ':' + item.id;
    if (ids.has(id)) throw new Error('중복된 저장 자료 목록입니다.');
    ids.add(id);
  }
  if (!(await c.session()) || !c.valid()) return null;
  return p;
}
export async function inspectSavedMaterial(
  s: MaterialScope,
  item: MaterialAsset,
  o: Options
): Promise<MaterialSource | null> {
  const c = context(s, o);
  if (!c.valid()) return null;
  itemOf(item);
  if (item.status !== 'available') throw new Error('확인 불가 자료의 원문을 읽을 수 없습니다.');
  const v = await c.read(selection(item));
  if (!c.valid()) return null;
  const source = await sourceOf(v, s, item);
  if (!c.valid() || !(await c.session()) || !c.valid()) return null;
  return source;
}
export async function downloadSavedMaterial(
  s: MaterialScope,
  source: MaterialSource,
  o: Options & { save: (bytes: ArrayBuffer, filename: string) => void }
) {
  const c = context(s, o);
  if (!c.valid()) return false;
  await sourceOf(source, s, source);
  if (!c.valid()) return false;
  const r = await c.fetcher(c.url(selection(source, 'material-text')), {
    cache: 'no-store',
    signal: o.signal,
  });
  if (!c.valid()) return false;
  if (!r.ok) {
    const v = await r.json().catch(() => null);
    if (!c.valid()) return false;
    throw new Error(typeof v?.error === 'string' ? v.error : '저장 자료 파일을 받지 못했습니다.');
  }
  const filename = `cora-material-${source.kind}-${source.textSha256!.slice(0, 16)}.txt`;
  if (
    r.headers.get('content-type') !== 'text/plain; charset=utf-8' ||
    r.headers.get('content-disposition') !== `attachment; filename="${filename}"` ||
    r.headers.get('x-cora-material-snapshot') !== source.snapshotHash ||
    r.headers.get('x-cora-package-sha256') !== source.textSha256
  )
    throw new Error('저장 자료 파일 정보를 확인하지 못했습니다.');
  const bytes = await r.arrayBuffer();
  if (!c.valid()) return false;
  if (bytes.byteLength !== source.textBytes || (await sha(bytes)) !== source.textSha256)
    throw new Error('저장 자료 파일의 바이트가 일치하지 않습니다.');
  if (!c.valid()) return false;
  const current = await c.read(selection(source));
  if (!c.valid()) return false;
  await sourceOf(current, s, source);
  if (!c.valid() || !(await c.session()) || !c.valid()) return false;
  o.save(bytes, filename);
  return true;
}
