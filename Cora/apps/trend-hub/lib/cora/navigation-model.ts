export const coraSections = [
  { id: 'home', label: '홈', path: '/workspace', params: { tab: 'overview' } },
  { id: 'plan', label: '기획', path: '/workspace', params: { tab: 'campaign' } },
  { id: 'content', label: '만들기', path: '/prepare', params: {} },
  { id: 'results', label: '결과', path: '/studio', params: { view: 'library' } },
  { id: 'brand', label: '브랜드·계정', path: '/workspace', params: { tab: 'knowledge' } },
  { id: 'settings', label: '설정', path: '/studio', params: { view: 'settings' } },
  { id: 'help', label: '도움말', path: '/help', params: {} },
] as const;
export type CoraSection = (typeof coraSections)[number]['id'];
/** Carry only the customer context. Request/project/actor/credentials never enter a menu link.
 * Even an invalid explicit customer remains explicit, so destination authorization cannot
 * silently fall back to a different customer's work. */
export function coraSectionLink(
  section: CoraSection,
  query: string,
  selectedClient?: string | null
) {
  const target = coraSections.find(s => s.id === section)!;
  const params = new URLSearchParams(target.params),
    source = new URLSearchParams(query);
  if (selectedClient !== undefined && selectedClient !== null) {
    if (selectedClient) params.set('clientId', selectedClient);
    else if (selectedClient === '') params.set('newClient', '1');
  } else if (source.has('clientId')) params.set('clientId', source.get('clientId')!);
  else if (source.get('newClient') === '1') params.set('newClient', '1');
  return target.path + (params.size ? '?' + params.toString() : '');
}
export function coraSectionFor(path: string, query: string): CoraSection {
  const q = new URLSearchParams(query);
  if (path === '/help') return 'help';
  if (path === '/prepare' || path.startsWith('/video')) return 'content';
  if (path.startsWith('/results/')) return 'results';
  if (path === '/workspace')
    return q.get('tab') === 'overview' || !q.get('tab')
      ? 'home'
      : q.get('tab') === 'reports'
        ? 'results'
        : q.get('tab') === 'executions'
          ? 'settings'
          : ['knowledge', 'account'].includes(q.get('tab')!)
            ? 'brand'
            : 'plan';
  if (path.startsWith('/studio'))
    return ['library', 'performance', 'publications'].includes(q.get('view') ?? '')
      ? 'results'
      : ['settings', 'team', 'billing'].includes(q.get('view') ?? '')
        ? 'settings'
        : ['clients', 'connections', 'assets'].includes(q.get('view') ?? 'clients')
          ? 'brand'
          : 'content';
  return 'home';
}

/** 만들기에서 고르는 세 갈래. 고른 브랜드만 넘긴다(작업·계정 값은 넘기지 않는다). */
export function contentChoices(clientId?: string) {
  const q = (extra: Record<string, string>) => {
    const p = new URLSearchParams(extra);
    if (clientId && /^[\da-f-]{36}$/i.test(clientId)) p.set('clientId', clientId);
    return p.size ? '?' + p.toString() : '';
  };
  return [
    {
      id: 'card',
      label: '카드뉴스',
      hint: '사진이 꽉 찬 표지와 짧은 제목으로 카드 초안을 만들고 고쳐요',
      href: '/studio' + q({}),
    },
    {
      id: 'video',
      label: '릴스·영상',
      hint: '장면마다 사진과 짧은 자막으로 릴스를 만들거나, 내 영상을 잘라 MP4로 받아요',
      href: '/video' + q({ new: '1' }),
    },
    {
      id: 'weekly',
      label: '주간 묶음',
      hint: '이번 주에 올릴 후보 3개를 골라 한 번에 준비해요',
      href: '/studio' + q({ view: 'weekly' }),
    },
  ] as const;
}
/** 브랜드를 아직 고르지 않았을 때 메뉴별 제목(홈과 기획이 같은 화면으로 보이지 않게). */
export const noClientHeading: Record<string, string> = {
  overview: '어느 브랜드의 홈을 볼까요?',
  campaign: '어느 브랜드를 기획할까요?',
  knowledge: '어느 브랜드의 자료를 볼까요?',
  account: '어느 브랜드의 계정을 볼까요?',
  reports: '어느 브랜드의 성과를 볼까요?',
};
/** 화면 틀(10/31): Cora 메뉴('cora'), 가입하지 않은 크리에이터가 여는 연결 화면은 메뉴 없이('bare'), 그 밖은 예전 트렌드 허브 틀('legacy'). */
export function shellFor(path: string): 'cora' | 'bare' | 'legacy' {
  if (path.startsWith('/creator/')) return 'bare';
  if (
    ['/workspace', '/prepare', '/help', '/terms', '/privacy', '/data-deletion'].includes(path) ||
    path.startsWith('/studio') ||
    path.startsWith('/video') ||
    path.startsWith('/results/')
  )
    return 'cora';
  return 'legacy';
}
