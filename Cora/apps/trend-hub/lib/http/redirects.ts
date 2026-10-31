/** 예전 주소를 새 주소로 바꾼 값을 돌려준다. 바꿀 주소가 아니면 null. 브랜드 선택(clientId)은 유지한다. */
const studioViews: Record<string, string> = { library: '/library', settings: '/settings' };

export function legacyRedirect(path: string, search: string): string | null {
  const query = new URLSearchParams(search);
  let target: string | null = null;
  if (path === '/workspace') target = '/library';
  else if (path === '/studio' && !query.has('projectId'))
    target = studioViews[query.get('view') ?? ''] ?? null;
  if (!target) return null;
  const keep = new URLSearchParams();
  const clientId = query.get('clientId');
  if (clientId) keep.set('clientId', clientId);
  return target + (keep.size ? '?' + keep.toString() : '');
}
