type FileInput = Pick<File, 'name' | 'size' | 'text'>;
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
export type FileSource = {
  id: string;
  brand: string;
  kind: 'file';
  title: string;
  preview: string;
  chars: number;
  url: string;
  fetchedAt: string;
  createdAt: string;
};
/** One explicit file selection; a stale selection never retries or changes accounts. */
export async function saveKnowledgeFile(
  actorId: string,
  brand: string,
  file: FileInput,
  o: Options
): Promise<{ source: FileSource; sources: FileSource[] } | null> {
  const valid = () => !o.signal.aborted && o.current(),
    fetcher = o.fetcher ?? fetch;
  if (!valid()) return null;
  if (!actorId) throw new Error('로그인을 다시 확인해 주세요.');
  if (!/\.(txt|md)$/i.test(file.name)) throw new Error('.txt 또는 .md 파일을 선택해 주세요.');
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > 200 * 1024)
    throw new Error('파일은 200KB 이하여야 합니다.');
  const read = async (url: string, body?: unknown) => {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: o.signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!valid()) return null;
    const value = await r.json();
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(
        typeof value?.error === 'string' ? value.error : '자료를 저장하지 못했습니다.'
      );
    return value;
  };
  const session = async () => {
    const v = await read('/api/cora/session');
    if (!valid()) return false;
    if (v?.user?.id !== actorId)
      throw new Error('로그인 계정이 바뀌었습니다. 파일을 다시 선택해 주세요.');
    return true;
  };
  try {
    if (!(await session())) return null;
    const content = await file.text();
    if (!valid()) return null;
    if (!content.trim() || content.includes('\0'))
      throw new Error('비어 있거나 읽을 수 없는 텍스트 파일입니다.');
    if (new TextEncoder().encode(content).byteLength > 200 * 1024)
      throw new Error('파일은 200KB 이하여야 합니다.');
    if (!(await session())) return null;
    const saved = await read('/api/cora/platform-knowledge', {
      action: 'file',
      actorId,
      brand,
      name: file.name,
      content,
    });
    if (!valid()) return null;
    if (!(await session())) return null;
    const list = await read('/api/cora/platform-knowledge?brand=' + encodeURIComponent(brand));
    if (!valid()) return null;
    if (!(await session())) return null;
    const source = saved?.source;
    if (
      !source ||
      typeof source.id !== 'string' ||
      source.kind !== 'file' ||
      source.brand !== brand.trim() ||
      source.preview !== content.slice(0, 120) ||
      source.chars !== content.length ||
      !Array.isArray(list?.sources)
    )
      throw new Error('저장 결과를 확인하지 못했습니다. 저장한 자료를 다시 확인해 주세요.');
    return { source, sources: list.sources };
  } catch (error) {
    if (!valid()) return null;
    try {
      if (!(await session())) return null;
    } catch {
      if (!valid()) return null;
      throw new Error('현재 로그인을 다시 확인해 주세요.');
    }
    if (!valid()) return null;
    throw error;
  }
}
