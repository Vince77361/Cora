export const coraSections = [
  { id: 'content', label: '만들기', path: '/prepare', params: {} },
  { id: 'results', label: '결과', path: '/library', params: {} },
  { id: 'brand', label: '브랜드·계정', path: '/studio', params: { view: 'clients' } },
  { id: 'settings', label: '설정', path: '/settings', params: {} },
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
  return withClient(target.path, target.params, query, selectedClient);
}
/** 목적지 주소에 고객 문맥(clientId·newClient)만 붙인다. */
function withClient(
  path: string,
  base: Record<string, string>,
  query: string,
  selectedClient?: string | null
) {
  const params = new URLSearchParams(base),
    source = new URLSearchParams(query);
  if (selectedClient !== undefined && selectedClient !== null) {
    if (selectedClient) params.set('clientId', selectedClient);
    else if (selectedClient === '') params.set('newClient', '1');
  } else if (source.has('clientId')) params.set('clientId', source.get('clientId')!);
  else if (source.get('newClient') === '1') params.set('newClient', '1');
  return path + (params.size ? '?' + params.toString() : '');
}

/** 왼쪽 메뉴(휴대폰은 아래 탭 막대). 자동 게시·성과 추적은 결과의 하위 화면이지만 자주 가므로 따로 둔다. */
export const railItems = [
  { id: 'content', label: '만들기', short: '만들기', group: 'main', path: '/prepare', params: {} },
  { id: 'results', label: '결과', short: '결과', group: 'main', path: '/library', params: {} },
  {
    id: 'autopost',
    label: '자동 게시',
    short: '게시',
    group: 'main',
    path: '/results/autopost',
    params: {},
  },
  {
    id: 'tracking',
    label: '성과 추적',
    short: '성과',
    group: 'main',
    path: '/results/tracking',
    params: {},
  },
  {
    id: 'brand',
    label: '브랜드·계정',
    short: '브랜드',
    group: 'main',
    path: '/studio',
    params: { view: 'clients' },
  },
  { id: 'settings', label: '설정', short: '설정', group: 'support', path: '/settings', params: {} },
  { id: 'help', label: '도움말', short: '도움말', group: 'support', path: '/help', params: {} },
] as const;
export type RailItem = (typeof railItems)[number]['id'];
export function railLink(item: RailItem, query: string, selectedClient?: string | null) {
  const target = railItems.find(i => i.id === item)!;
  return withClient(target.path, target.params, query, selectedClient);
}
/** 메뉴에서 지금 위치. 약관·방침·삭제 안내처럼 메뉴에 없는 화면은 null. */
export function railItemFor(path: string, query: string): RailItem | null {
  if (['/terms', '/privacy', '/data-deletion'].includes(path)) return null;
  if (path.startsWith('/results/autopost')) return 'autopost';
  if (path.startsWith('/results/tracking')) return 'tracking';
  return coraSectionFor(path, query);
}
/** 카드·영상 편집 중에는 작업 화면이 넓어야 하므로 메뉴를 아이콘 폭으로 접는다. */
export function railFocus(path: string, query: string) {
  if (path.startsWith('/video')) return new URLSearchParams(query).has('id');
  return path.startsWith('/studio') && coraSectionFor(path, query) === 'content';
}
export function coraSectionFor(path: string, query: string): CoraSection {
  const view = new URLSearchParams(query).get('view') ?? '';
  if (path === '/help') return 'help';
  if (path === '/prepare' || path.startsWith('/video')) return 'content';
  if (path === '/library' || path.startsWith('/results/')) return 'results';
  if (path === '/settings') return 'settings';
  if (path.startsWith('/studio')) {
    if (['library', 'publications'].includes(view)) return 'results';
    if (view === 'settings') return 'settings';
    if (['clients', 'connections', 'assets'].includes(view)) return 'brand';
  }
  return 'content';
}

/** 만들기에서 고르는 두 갈래. 고른 브랜드만 넘긴다(작업·계정 값은 넘기지 않는다). */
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
  ] as const;
}
/** 크리에이터 연결 화면만 메뉴 없이, 나머지는 모두 Cora 메뉴 틀. */
export function shellFor(path: string): 'cora' | 'bare' {
  return path.startsWith('/creator/') ? 'bare' : 'cora';
}
/** 영상 목록: 메뉴의 결과 화면과 같은 곳(영상 탭). 영상 편집기 '‹ 내 영상'이 여기로 돌아간다. */
export function videoListHref(clientId?: string | null) {
  return '/library?' + new URLSearchParams({ kind: 'video', ...(clientId ? { clientId } : {}) });
}
