import type { Draft, Project } from './model';
import { studioDraft } from './studio-draft';
import { inspectLogoLayout } from './editor/logo-layout';

export type LogoLayoutReport = {
  actorId: string;
  projectId: string;
  clientId: string | null;
  projectVersion: number;
  snapshotHash: string;
  inspection: ReturnType<typeof inspectLogoLayout>;
};
type Source = Project & { access?: 'owner' | 'editor'; ownerEmail?: string };
type Options = {
  current: () => boolean;
  signal: AbortSignal;
  fetcher?: typeof fetch;
  hasher?: (text: string) => Promise<string>;
};
export function logoLayoutSourceJSON(value: Source) {
  const { access, ownerEmail, ...source } = value;
  return JSON.stringify(source);
}
async function sha256(text: string) {
  const bytes = Uint8Array.from(new TextEncoder().encode(text)).buffer;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b =>
    b.toString(16).padStart(2, '0')
  ).join('');
}
export async function requestLogoLayout(
  actorId: string,
  draft: Draft,
  project: Source | null,
  o: Options
): Promise<LogoLayoutReport | null> {
  const valid = () => !o.signal.aborted && o.current();
  if (!valid()) return null;
  if (!project) throw new Error('저장한 작업을 먼저 열어 주세요.');
  const expected = logoLayoutSourceJSON(project),
    input = JSON.stringify(draft);
  const fetcher = o.fetcher ?? fetch,
    hash = o.hasher ?? sha256;
  const read = async (url: string) => {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: o.signal,
    });
    if (!valid()) return null;
    const value = await r.json();
    if (!valid()) return null;
    if (!r.ok) throw new Error('저장본과 현재 접근 권한을 다시 확인해 주세요.');
    return value;
  };
  const session = async () => {
    const value = await read('/api/cora/session');
    if (!valid()) return false;
    if (value?.user?.id !== actorId)
      throw new Error('로그인 계정이 바뀌었습니다. 작업을 다시 열어 주세요.');
    return true;
  };
  const url = '/api/cora/projects/' + encodeURIComponent(project.id);
  const source = async () => {
    const value = await read(url);
    if (!valid()) return null;
    const p = value?.project as Source | undefined;
    if (
      !p ||
      p.id !== project.id ||
      p.version !== project.version ||
      (p.clientId ?? null) !== (draft.clientId ?? null) ||
      logoLayoutSourceJSON(p) !== expected ||
      JSON.stringify(studioDraft(p)) !== input
    )
      throw new Error('저장본이 바뀌었습니다. 편집 내용을 저장하거나 작업을 다시 열어 주세요.');
    return p;
  };
  try {
    if (!(await session())) return null;
    const before = await source();
    if (!before) return null;
    const snapshotHash = await hash(logoLayoutSourceJSON(before));
    if (!valid()) return null;
    if (!/^[a-f0-9]{64}$/.test(snapshotHash)) throw new Error('저장본 확인값을 읽지 못했습니다.');
    if (!(await session())) return null;
    const params = new URLSearchParams({
      format: 'logo-layout',
      actorId,
      clientId: before.clientId ?? '',
      version: String(before.version),
      snapshotHash,
    });
    const value = await read(url + '?' + params);
    if (!valid()) return null;
    if (
      value?.actorId !== actorId ||
      value?.projectId !== before.id ||
      value?.clientId !== (before.clientId ?? null) ||
      value?.projectVersion !== before.version ||
      value?.snapshotHash !== snapshotHash ||
      JSON.stringify(value?.inspection) !== JSON.stringify(inspectLogoLayout(before))
    )
      throw new Error('로고 배치 결과가 저장본과 일치하지 않습니다.');
    const after = await source();
    if (!after) return null;
    if (!(await session()) || !valid()) return null;
    return value as LogoLayoutReport;
  } catch (error) {
    if (!valid()) return null;
    try {
      if (!(await session())) return null;
    } catch {
      if (!valid()) return null;
      throw new Error('현재 로그인과 접근 권한을 다시 확인해 주세요.');
    }
    if (!valid()) return null;
    throw error;
  }
}
