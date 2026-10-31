import { toErrorMessage } from '@/lib/http/errors';
export type OrphanFileScope = { actorId: string; clientId: string };
export type OrphanFile = {
  id: string;
  clientId: string;
  projectId: string;
  projectVersion: number;
  sha256: string;
  bytes: number;
  filename: string;
  createdAt: string;
  fileKind: 'video' | 'svg' | 'png';
  reason: 'project-deleted' | 'project-moved';
};
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
const identifier = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(v);
const invalid = '정리할 파일 정보를 확인하지 못했습니다. 목록을 다시 조회해 주세요.';
const fields = [
  'id',
  'clientId',
  'projectId',
  'projectVersion',
  'sha256',
  'bytes',
  'filename',
  'createdAt',
  'fileKind',
  'reason',
] as const;
function item(v: unknown, s: OrphanFileScope): OrphanFile {
  const r = v as OrphanFile;
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    !identifier(r.id) ||
    r.clientId !== s.clientId ||
    !identifier(r.projectId) ||
    !Number.isSafeInteger(r.projectVersion) ||
    r.projectVersion < 1 ||
    typeof r.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(r.sha256) ||
    !Number.isSafeInteger(r.bytes) ||
    r.bytes < 4 ||
    typeof r.filename !== 'string' ||
    !r.filename ||
    typeof r.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(r.createdAt)) ||
    !['video', 'svg', 'png'].includes(r.fileKind) ||
    !['project-deleted', 'project-moved'].includes(r.reason)
  )
    throw new Error(invalid);
  return { ...r };
}
/** Explicit owner metadata read or one deletion POST. Aborting a browser request cannot undo a committed deletion. */
export async function requestOrphanFiles(
  s: OrphanFileScope,
  selected: OrphanFile | null,
  o: Options
) {
  const valid = () => !o.signal.aborted && o.current(),
    fetcher = o.fetcher ?? fetch;
  if (!valid()) return null;
  if (!identifier(s.actorId) || !identifier(s.clientId)) throw new Error(invalid);
  // Capture the exact selected metadata before any await.
  const target = selected ? item(selected, s) : null;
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
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(
        toErrorMessage(v, '파일 정리를 완료하지 못했습니다. 목록을 다시 조회해 주세요.')
      );
    return v;
  };
  const session = async () => {
    const v = await read('/api/cora/session');
    if (!valid()) return false;
    if (v?.user?.id !== s.actorId) throw new Error('현재 로그인을 다시 확인해 주세요.');
    return true;
  };
  try {
    if (!(await session())) return null;
    const list = await read(
      '/api/cora/production-files?' + new URLSearchParams({ ...s, orphans: '1' })
    );
    if (!valid() || !(await session())) return null;
    if (
      list?.format !== 'cora-orphan-files-v1' ||
      list.clientId !== s.clientId ||
      !Array.isArray(list.items) ||
      !Number.isSafeInteger(list.total) ||
      list.total !== list.items.length ||
      list.total > 100
    )
      throw new Error(invalid);
    const items: OrphanFile[] = list.items.map((v: unknown) => item(v, s));
    if (new Set(items.map(v => v.id)).size !== items.length) throw new Error(invalid);
    if (!target) return { kind: 'list' as const, items, total: list.total as number };
    const current = items.find(v => v.id === target.id);
    if (!current || fields.some(k => current[k] !== target[k]))
      throw new Error('선택한 파일의 정리 조건이 바뀌었습니다. 목록을 다시 조회해 주세요.');
    const v = await read('/api/cora/production-files', {
      action: 'delete-orphan-file',
      confirm: true,
      actorId: s.actorId,
      clientId: s.clientId,
      projectId: target.projectId,
      fileId: target.id,
      projectVersion: target.projectVersion,
      sha256: target.sha256,
    });
    if (!valid() || !(await session())) return null;
    if (
      v?.deleted !== true ||
      v.fileId !== target.id ||
      v.deletedBy !== s.actorId ||
      typeof v.deletedAt !== 'string' ||
      !Number.isFinite(Date.parse(v.deletedAt)) ||
      typeof v.reused !== 'boolean'
    )
      throw new Error('삭제 응답을 확인하지 못했습니다. 다시 삭제하지 말고 목록을 조회해 주세요.');
    return { kind: 'deleted' as const, fileId: target.id, deletedAt: v.deletedAt as string };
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
