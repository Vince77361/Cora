export type KnowledgeCommand =
  | { action: 'note'; title: string; text: string }
  | { action: 'link'; url: string }
  | { action: 'delete'; id: string };
export type KnowledgeSource = {
  id: string;
  brand: string;
  kind: 'note' | 'link' | 'file';
  title: string;
  url: string;
  fetchedAt: string;
  chars: number;
  createdAt: string;
  preview: string;
};
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
const invalid = '자료 결과를 확인하지 못했습니다. 저장한 자료를 다시 확인해 주세요.';
/** A single explicit command, or a read. Browser cancellation cannot undo an already committed POST. */
export async function requestKnowledge(
  actorId: string,
  brand: string,
  command: KnowledgeCommand | null,
  o: Options
): Promise<KnowledgeSource[] | null> {
  const valid = () => !o.signal.aborted && o.current(),
    fetcher = o.fetcher ?? fetch;
  if (!valid()) return null;
  if (!actorId) throw new Error('로그인을 다시 확인해 주세요.');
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
        typeof value?.error === 'string' ? value.error : '자료 작업을 완료하지 못했습니다.'
      );
    return value;
  };
  const session = async () => {
    const v = await read('/api/cora/session');
    if (!valid()) return false;
    if (v?.user?.id !== actorId) throw new Error('현재 로그인을 다시 확인해 주세요.');
    return true;
  };
  const sourceValid = (s: KnowledgeSource) =>
    s &&
    typeof s.id === 'string' &&
    !!s.id &&
    s.brand === brand.trim() &&
    ['note', 'link', 'file'].includes(s.kind) &&
    ['title', 'url', 'fetchedAt', 'createdAt', 'preview'].every(
      k => typeof s[k as keyof KnowledgeSource] === 'string'
    ) &&
    Number.isSafeInteger(s.chars) &&
    s.chars >= 0;
  try {
    if (!(await session())) return null;
    let saved;
    if (command) {
      saved = await read('/api/cora/platform-knowledge', {
        ...command,
        actorId,
        ...(command.action === 'delete' ? {} : { brand }),
      });
      if (!valid() || !(await session())) return null;
    }
    const list = await read('/api/cora/platform-knowledge?brand=' + encodeURIComponent(brand));
    if (!valid() || !(await session())) return null;
    const sources: KnowledgeSource[] = list?.sources;
    if (
      !Array.isArray(sources) ||
      !sources.every(sourceValid) ||
      new Set(sources.map(s => s.id)).size !== sources.length
    )
      throw new Error(invalid);
    if (command?.action === 'delete') {
      if (saved?.deleted !== true || sources.some(s => s.id === command.id))
        throw new Error(invalid);
    } else if (command) {
      const s: KnowledgeSource = saved?.source;
      if (
        !sourceValid(s) ||
        s.kind !== command.action ||
        !sources.some(
          row =>
            row.id === s.id &&
            ['brand', 'kind', 'title', 'url', 'fetchedAt', 'chars', 'createdAt', 'preview'].every(
              k => row[k as keyof KnowledgeSource] === s[k as keyof KnowledgeSource]
            )
        )
      )
        throw new Error(invalid);
      if (
        command.action === 'note' &&
        (s.preview !== command.text.slice(0, 120) ||
          s.chars !== command.text.length ||
          s.title !== (command.title.trim() || command.text.trim().slice(0, 20)) ||
          s.url !== '')
      )
        throw new Error(invalid);
    }
    return sources;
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
