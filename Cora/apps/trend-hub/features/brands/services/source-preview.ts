import type { ImportedMaterial } from '@/features/planning/server';
export type SourceScope = { actorId: string; clientId: string; version: number };
export type PreviewOptions = {
  current: () => boolean;
  signal: AbortSignal;
  fetcher?: typeof fetch;
};
export const sourceOriginLabel = (kind: ImportedMaterial['origin']['kind']) =>
  ({
    url: 'URL 추출',
    text_file: '텍스트 파일 추출',
    pdf: 'PDF 추출',
    docx: 'DOCX 추출',
    pptx: 'PPTX 추출',
  })[kind];
const changed = '자료를 읽는 동안 로그인·브랜드·저장본이 바뀌었습니다. 현재 입력을 확인해 주세요.';
export async function readSourceFile(
  file: Pick<File, 'name' | 'size' | 'arrayBuffer'>,
  o: PreviewOptions
) {
  const valid = () => o.current() && !o.signal.aborted;
  if (!valid()) return null;
  if (!file.name.trim() || file.name.length > 160 || !/\.(txt|md|pdf|docx|pptx)$/i.test(file.name))
    throw new Error(
      'TXT·MD·PDF·DOCX·PPTX 파일을 선택해 주세요. 옛 DOC·PPT와 OCR은 지원하지 않습니다.'
    );
  if (file.size < 1 || file.size > 2_000_000) throw new Error('파일은 2MB 이내여야 합니다.');
  const buffer = await file.arrayBuffer().catch(() => {
    throw new Error('파일을 읽지 못했습니다. 원문을 직접 입력해 주세요.');
  });
  if (!valid()) return null;
  if (buffer.byteLength !== file.size) throw new Error('선택한 파일의 크기를 확인하지 못했습니다.');
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name: file.name, base64: btoa(binary) };
}
function materialOf(v: ImportedMaterial, value: { url?: string; name?: string }): ImportedMaterial {
  const fail = () => {
    throw new Error('가져온 자료의 형식과 출처를 확인하지 못했습니다.');
  };
  if (
    !v ||
    typeof v.title !== 'string' ||
    !v.title.trim() ||
    v.title.length > 160 ||
    typeof v.text !== 'string' ||
    v.text.trim().length < 10 ||
    v.text.length > 6000 ||
    typeof v.url !== 'string' ||
    v.url.length > 1000 ||
    !Array.isArray(v.warnings) ||
    v.warnings.some(x => typeof x !== 'string' || x.length > 2000) ||
    !Number.isSafeInteger(v.totalChars) ||
    v.totalChars < v.text.length ||
    v.totalChars > 1_000_000
  )
    fail();
  const origin = v.origin;
  if (
    !origin ||
    !['url', 'text_file', 'pdf', 'docx', 'pptx'].includes(origin.kind) ||
    typeof origin.name !== 'string' ||
    origin.name.length > 160 ||
    typeof origin.importedAt !== 'string' ||
    !Number.isFinite(Date.parse(origin.importedAt)) ||
    typeof origin.truncated !== 'boolean'
  )
    fail();
  if (value.url !== undefined) {
    if (origin.kind !== 'url' || origin.name !== '') fail();
    try {
      const u = new URL(v.url);
      if (u.protocol !== 'https:' || u.username || u.password) fail();
    } catch {
      fail();
    }
  } else {
    const name = value.name ?? '',
      kind = /\.docx$/i.test(name)
        ? 'docx'
        : /\.pptx$/i.test(name)
          ? 'pptx'
          : /\.pdf$/i.test(name)
            ? 'pdf'
            : 'text_file';
    if (origin.kind !== kind || origin.name !== name.trim() || v.url !== '') fail();
  }
  return v;
}
export async function requestSourcePreview(
  s: SourceScope,
  value: { url?: string; name?: string; base64?: string },
  o: PreviewOptions
): Promise<ImportedMaterial | null> {
  const valid = () => o.current() && !o.signal.aborted,
    fetcher = o.fetcher ?? fetch;
  async function read(url: string, init: RequestInit = {}) {
    if (!valid()) return null;
    const r = await fetcher(url, { cache: 'no-store', signal: o.signal, ...init });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    return { r, v };
  }
  async function session() {
    const v = await read('/api/cora/session');
    if (!v) return false;
    if (!v.r.ok || v.v.user?.id !== s.actorId) throw new Error(changed);
    return true;
  }
  async function state() {
    const v = await read(
      '/api/cora/strategy?' + new URLSearchParams({ actorId: s.actorId, clientId: s.clientId })
    );
    if (!v) return null;
    if (
      !v.r.ok ||
      v.v.client?.id !== s.clientId ||
      v.v.client?.access !== 'owner' ||
      v.v.profile?.version !== s.version
    )
      throw new Error(changed);
    return JSON.stringify(v.v);
  }
  if (!valid()) return null;
  if (!(await session())) return null;
  const before = await state();
  if (before === null || !valid()) return null;
  let result: Awaited<ReturnType<typeof read>> = null,
    error: unknown;
  try {
    result = await read('/api/cora/strategy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'source-preview', ...s, ...value }),
    });
  } catch (e) {
    error = e;
  }
  if (!valid()) return null;
  const after = await state();
  if (after === null || !(await session()) || !valid()) return null;
  if (before !== after) throw new Error(changed);
  if (error)
    throw new Error(
      '자료 응답을 받지 못했습니다. 원문을 직접 입력해 주세요. 자동으로 다시 요청하지 않습니다.'
    );
  if (!result) return null;
  if (!result.r.ok)
    throw new Error(
      typeof result.v?.error === 'string'
        ? result.v.error
        : '자료를 읽지 못했습니다. 원문을 직접 입력해 주세요.'
    );
  if (result.r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    throw new Error('자료 응답을 확인하지 못했습니다.');
  return materialOf(result.v, value);
}
