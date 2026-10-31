/** Links never grant access: every destination still authorizes the account and client. */
const uuid = (s: string) => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(s);
export const entryViews = [
  'clients',
  'ads',
  'performance',
  'connections',
  'reviews',
  'publications',
  'library',
  'settings',
  'weekly',
  'workbench',
  'assets',
  'team',
] as const;
export type EntryView = (typeof entryViews)[number];
/** Resolve both restored sessions and fresh logins from the same authorized list.
 * An explicit unavailable link must not silently open a different customer. */
export function workspaceClientEntry(clients: ReadonlyArray<{ id: string }>, query: string) {
  const params = new URLSearchParams(query),
    requested = params.get('clientId');
  if (requested !== null) {
    const allowed = uuid(requested) && clients.some(c => c.id === requested);
    return {
      clientId: allowed ? requested : '',
      message: allowed
        ? ''
        : '링크의 고객사를 열 수 없습니다. 접근 가능한 고객사를 직접 선택해 주세요.',
    };
  }
  if (params.get('newClient') === '1') return { clientId: '', message: '' };
  return { clientId: clients[0]?.id ?? '', message: '' };
}
/** Call only after the selected client has passed the destination API check. */
export function workspaceClientQuery(query: string, clientId: string) {
  if (!uuid(clientId)) throw new Error('고객사 ID를 확인해 주세요.');
  const params = new URLSearchParams(query);
  if (params.get('clientId') !== clientId) {
    params.delete('planId');
    params.delete('planVersion');
  }
  params.delete('newClient');
  params.set('clientId', clientId);
  return params.toString();
}
export function studioLink({
  clientId,
  projectId,
  view,
}: {
  clientId?: string;
  projectId?: string;
  view?: string;
}) {
  const q = new URLSearchParams();
  if (clientId && uuid(clientId)) q.set('clientId', clientId);
  if (projectId && uuid(projectId)) q.set('projectId', projectId);
  else if (view && entryViews.includes(view as EntryView)) q.set('view', view);
  return '/studio' + (q.size ? '?' + q.toString() : '');
}
export function studioEntry(query: string) {
  const q = new URLSearchParams(query),
    clientId = q.get('clientId') ?? '',
    projectId = q.get('projectId') ?? '',
    view = q.get('view') ?? 'clients';
  if ((clientId && !uuid(clientId)) || (projectId && !uuid(projectId)))
    throw new Error('작업 링크의 고객사·콘텐츠 ID를 확인해 주세요.');
  if (q.has('view') && !entryViews.includes(view as EntryView))
    throw new Error('자동 준비에서 지원하지 않는 작업 화면입니다.');
  return {
    clientId,
    projectId,
    view: view as EntryView,
    hasEntry: q.has('clientId') || q.has('projectId') || q.has('view'),
  };
}
