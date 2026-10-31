import type { Draft, Project, Slide } from './model';
import { studioDraft } from './studio-draft';
import { logoLayoutSourceJSON } from './logo-layout-request';
import { measureDraftText, type DraftTextInspection } from './editor/draft-text-measure';

type Source = Project & { access?: 'owner' | 'editor'; ownerEmail?: string };
type Options = {
  signal: AbortSignal;
  current: () => boolean;
  fetcher?: typeof fetch;
  measure?: typeof measureDraftText;
};
export type DraftTextReport = { projectVersion: number; inspection: DraftTextInspection };
/** One explicit local measurement between fresh actor and whole saved-source reads. No retries or writes. */
export async function requestDraftTextMeasurement(
  actorId: string,
  draft: Draft,
  project: Source | null,
  render: (s: Slide, d: Draft, i: number) => string,
  o: Options
): Promise<DraftTextReport | null> {
  if (o.signal.aborted || !o.current()) return null;
  if (!project) throw new Error('저장한 작업을 먼저 열어 주세요.');
  const input = JSON.stringify(draft),
    source = logoLayoutSourceJSON(project);
  const live = () =>
    !o.signal.aborted &&
    o.current() &&
    JSON.stringify(draft) === input &&
    logoLayoutSourceJSON(project) === source;
  const fetcher = o.fetcher ?? fetch;
  const read = async (url: string) => {
    if (!live()) return null;
    const response = await fetcher(url, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: o.signal,
    });
    if (!live()) return null;
    const value = await response.json();
    if (!live()) return null;
    if (!response.ok) throw new Error('저장본과 현재 접근 권한을 다시 확인해 주세요.');
    return value;
  };
  const session = async () => {
    const value = await read('/api/cora/session');
    if (!live()) return false;
    if (value?.user?.id !== actorId)
      throw new Error('로그인 계정이 바뀌었습니다. 작업을 다시 열어 주세요.');
    return true;
  };
  const saved = async () => {
    const value = await read('/api/cora/projects/' + encodeURIComponent(project.id));
    if (!live()) return false;
    const p = value?.project as Source | undefined;
    if (
      !p ||
      p.id !== project.id ||
      p.version !== project.version ||
      (p.clientId ?? null) !== (draft.clientId ?? null) ||
      logoLayoutSourceJSON(p) !== source ||
      JSON.stringify(studioDraft(p)) !== input
    )
      throw new Error('저장본이 바뀌었습니다. 편집 내용을 저장하거나 작업을 다시 열어 주세요.');
    return true;
  };
  try {
    if (!(await session()) || !(await saved())) return null;
    const inspection = await (o.measure ?? measureDraftText)(draft, render, o.signal, live);
    if (!inspection || !live()) return null;
    if (!(await saved()) || !(await session()) || !live()) return null;
    return { projectVersion: project.version, inspection };
  } catch (error) {
    if (!live()) return null;
    try {
      if (!(await session())) return null;
    } catch {
      if (!live()) return null;
      throw new Error('현재 로그인과 접근 권한을 다시 확인해 주세요.');
    }
    if (!live()) return null;
    throw error;
  }
}
