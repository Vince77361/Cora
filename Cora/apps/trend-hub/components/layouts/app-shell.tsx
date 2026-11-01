'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  railFocus,
  railItemFor,
  railItems,
  railLink,
  shellFor,
  type RailItem,
} from '@/lib/navigation/navigation-model';
import { CoraNavigationContext, type NavigationScope } from './navigation-context';
import { ConsentBanner } from '@/features/auth';
import { CoraIcon } from '@/components/ui/cora-icon';
import { NavIcon } from '@/components/ui/nav-icon';
import { requestLogout } from '@/lib/navigation/logout-event';
import { useLogoutMutation, useSession } from '@/hooks/use-session';

/**
 * 앱 틀(11/1 리디자인): 넓은 화면은 왼쪽 메뉴(맨 위 작업 브랜드), 휴대폰은 위 막대 + 아래 탭 막대.
 * 카드·영상 편집 중에는 왼쪽 메뉴를 아이콘 폭으로 접는다.
 */
export function LegacyShell({ children }: { children: React.ReactNode }) {
  const path = usePathname(),
    [scope, setScope] = useState<NavigationScope | null>(null),
    [query, setQuery] = useState('');
  useEffect(() => {
    setQuery(window.location.search);
  }, [path]);
  // 로그인 상태(10/31): 로그인 전에는 메뉴를 숨긴다.
  const session = useSession(),
    logoutMutation = useLogoutMutation(),
    [leaving, setLeaving] = useState(false);
  // undefined: 아직 모름(메뉴를 그대로 둔다), null: 로그인 안 함.
  const account: { email: string } | null | undefined = session.isPending
    ? undefined
    : session.data?.user
      ? { email: String(session.data.user.email ?? '') }
      : null;
  async function logout() {
    if (leaving) return;
    setLeaving(true);
    try {
      if (!(await requestLogout())) return;
      await logoutMutation.mutateAsync();
      window.location.assign('/');
    } catch {
      // 로그아웃에 실패하면 화면을 그대로 둔다.
    } finally {
      setLeaving(false);
    }
  }
  const shell = shellFor(path ?? '');
  if (shell === 'bare') return <div className="cora-app">{children}</div>;
  const byPath = railItemFor(path ?? '', query);
  // 화면이 알려 준 위치(scope)를 따르되, 자동 게시·성과 추적은 주소로 정한다.
  const current: RailItem | null =
    byPath === null || byPath === 'autopost' || byPath === 'tracking'
      ? byPath
      : (scope?.section ?? byPath);
  // 화면이 편집 중이라고 알리면 그대로 따르고(작업실은 /library에서도 편집한다),
  // 알리지 않으면 주소로 정하되 지금 위치가 '만들기'일 때만 접는다.
  const focus = scope?.focus ?? (railFocus(path ?? '', query) && current === 'content');
  const brandName = scope?.name || (!scope?.clientId ? '브랜드 미선택' : '브랜드 확인 중');
  const signedIn = account !== null;
  const item = (i: (typeof railItems)[number], short = false) => (
    <a
      key={i.id}
      href={railLink(i.id, query, scope?.clientId)}
      aria-current={current === i.id ? 'page' : undefined}
      aria-disabled={scope?.blocked || undefined}
      title={focus && !short ? i.label : undefined}
      onClick={e => {
        if (scope?.blocked) e.preventDefault();
      }}
    >
      <NavIcon name={i.id} />
      <span>{short ? i.short : i.label}</span>
    </a>
  );
  const accountTools = account && (
    <div className="rail-account">
      <span className="rail-email" title={account.email}>
        {account.email}
      </span>
      <button
        type="button"
        className="rail-logout"
        disabled={leaving}
        onClick={() => void logout()}
      >
        <NavIcon name="logout" size={18} />
        <span>로그아웃</span>
      </button>
    </div>
  );
  return (
    <CoraNavigationContext.Provider value={setScope}>
      <div className="cora-app" data-rail={signedIn ? (focus ? 'focus' : 'open') : 'none'}>
        {signedIn && (
          <aside className="cora-rail" aria-label="Cora 메뉴">
            <a className="rail-logo" href={railLink('content', query, scope?.clientId)}>
              <CoraIcon size={28} />
              <span>Cora</span>
            </a>
            <div className="rail-brand" aria-label="현재 브랜드" title={brandName}>
              <i aria-hidden="true">{brandName.slice(0, 1)}</i>
              <span>
                <b>{brandName}</b>
                <small>작업 브랜드</small>
              </span>
            </div>
            <nav className="rail-main" aria-label="Cora 전체 작업">
              {railItems.filter(i => i.group === 'main').map(i => item(i))}
            </nav>
            <nav className="rail-support" aria-label="설정과 도움말">
              {railItems.filter(i => i.group === 'support').map(i => item(i))}
            </nav>
            {accountTools}
            <details className="rail-more">
              <summary aria-label="더보기">
                <NavIcon name="more" />
              </summary>
              <div className="rail-more-menu">
                {railItems.filter(i => i.group === 'support').map(i => item(i))}
                {accountTools}
              </div>
            </details>
          </aside>
        )}
        <div className="cora-main">
          {path !== '/terms' && path !== '/privacy' && <ConsentBanner />}
          {children}
        </div>
        {signedIn && (
          <nav className="cora-tabbar" aria-label="Cora 주요 메뉴">
            {railItems.filter(i => i.group === 'main').map(i => item(i, true))}
          </nav>
        )}
      </div>
    </CoraNavigationContext.Provider>
  );
}
