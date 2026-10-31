'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  coraSections,
  coraSectionFor,
  coraSectionLink,
  shellFor,
} from '@/lib/cora/navigation-model';
import { CoraNavigationContext, type NavigationScope } from './navigation-context';
import { ConsentBanner } from './consent-banner';
import { CoraIcon } from './cora-icon';
import { requestLogout } from '@/lib/cora/logout-event';
export function LegacyShell({
  children,
  legacy,
}: {
  children: React.ReactNode;
  legacy: React.ReactNode;
}) {
  const path = usePathname(),
    [scope, setScope] = useState<NavigationScope | null>(null),
    [query, setQuery] = useState('');
  useEffect(() => {
    setQuery(window.location.search);
  }, [path]);
  // 로그인 상태(10/31): 로그인 전에는 메뉴를 숨기고, 계정·로그아웃은 '더보기' 한 곳에 둔다.
  const [account, setAccount] = useState<{ email: string } | null | undefined>(undefined),
    [leaving, setLeaving] = useState(false);
  useEffect(() => {
    let live = true;
    fetch('/api/cora/session', { cache: 'no-store' })
      .then(r => r.json())
      .then(v => {
        if (live) setAccount(v?.user ? { email: String(v.user.email ?? '') } : null);
      })
      .catch(() => {
        if (live) setAccount(null);
      });
    return () => {
      live = false;
    };
  }, [path]);
  async function logout() {
    if (leaving) return;
    setLeaving(true);
    try {
      if (!(await requestLogout())) return;
      const r = await fetch('/api/cora/session', { method: 'DELETE' });
      if (r.ok) window.location.assign('/workspace');
    } finally {
      setLeaving(false);
    }
  }
  const shell = shellFor(path ?? '');
  if (shell === 'legacy') return <>{legacy}</>;
  if (shell === 'bare') return <div className="cora-app">{children}</div>;
  const section = scope?.section ?? coraSectionFor(path, query);
  const link = (id: (typeof coraSections)[number]['id']) =>
    coraSectionLink(id, query, scope?.clientId);
  const item = (s: (typeof coraSections)[number]) => (
    <a
      key={s.id}
      href={link(s.id)}
      aria-current={section === s.id ? 'page' : undefined}
      aria-disabled={scope?.blocked || undefined}
      onClick={e => {
        if (scope?.blocked) e.preventDefault();
      }}
    >
      {s.label}
    </a>
  );
  return (
    <CoraNavigationContext.Provider value={setScope}>
      <div className="cora-app">
        <header className="cora-navigation">
          <div className="identity">
            <span className="wordmark">
              <CoraIcon size={26} />
              <span>
                Cora<i>.</i>
              </span>
            </span>
            {account !== null && (
              <span className="context" aria-label="현재 브랜드">
                <i aria-hidden="true" />
                {scope?.name || (!scope?.clientId ? '브랜드 미선택' : '브랜드 확인 중')}
              </span>
            )}
          </div>
          {account !== null && (
            <nav aria-label="Cora 전체 작업">
              {coraSections.slice(0, 4).map(item)}
              <details>
                <summary>더보기</summary>
                <div className="support">
                  {coraSections.slice(4).map(item)}
                  {account && (
                    <>
                      <span className="account-email">{account.email}</span>
                      <button
                        type="button"
                        className="account-logout"
                        disabled={leaving}
                        onClick={() => void logout()}
                      >
                        로그아웃
                      </button>
                    </>
                  )}
                </div>
              </details>
            </nav>
          )}
        </header>
        {path !== '/terms' && path !== '/privacy' && <ConsentBanner />}
        {children}
      </div>
    </CoraNavigationContext.Provider>
  );
}
