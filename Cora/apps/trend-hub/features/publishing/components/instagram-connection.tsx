'use client';
import { useEffect, useRef, useState } from 'react';
import type { ClientAccountBinding } from '@/features/brands/server';
import { instagramReturnNotice } from '@/features/publishing/services/instagram-return';
import { AccountSupport } from './account-support';
import s from '@/components/ui/workbench.module.css';
import { toErrorMessage } from '@/lib/http/errors';
type View = {
  clientId: string;
  access: 'owner' | 'editor';
  binding: ClientAccountBinding | null;
  accounts: {
    igUserId: string;
    username: string;
    active: boolean;
    access: string;
    expiresAt: string;
    boundClientId: string | null;
  }[];
};
type Setup = {
  localConfigReady: boolean;
  checks: { id: string; label: string; ready: boolean; help: string }[];
};
async function request(url: string, data?: unknown) {
  const r = await fetch(url, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const v = await r.json();
  if (!r.ok) throw new Error(toErrorMessage(v));
  return v;
}
export function InstagramConnection({
  clientId = '',
  focused = true,
}: {
  clientId?: string;
  focused?: boolean;
}) {
  const [data, setData] = useState<View | null>(null),
    [setup, setSetup] = useState<Setup | null>(null),
    [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const scope = useRef(0);
  const url = '/api/cora/client-accounts?clientId=' + encodeURIComponent(clientId);
  useEffect(() => {
    const current = ++scope.current;
    let cancelled = false;
    setBusy(false);
    setData(null);
    setSetup(null);
    setSelected('');
    setError('');
    setNotice(instagramReturnNotice(window.location.search, clientId)?.text ?? '');
    const load = async () => {
      if (focused && !clientId) return;
      const view: View = focused
        ? await request(url)
        : {
            clientId: '',
            access: 'owner',
            binding: null,
            accounts: (await request('/api/cora/connect/instagram?status=1')).accounts,
          };
      const ready =
        view.access === 'owner' ? await request('/api/cora/connect/instagram?setup=1') : null;
      if (!cancelled && scope.current === current) {
        setData(view);
        setSelected(view.binding?.igUserId ?? '');
        setSetup(ready);
      }
    };
    void load().catch(e => {
      if (!cancelled && scope.current === current) setError(e.message);
    });
    return () => {
      cancelled = true;
      scope.current++;
    };
  }, [clientId, focused, url]);
  async function connect() {
    if (busy) return;
    const current = scope.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await request(
        '/api/cora/connect/instagram?' +
          new URLSearchParams({
            json: '1',
            access: 'read',
            ...(focused && clientId ? { clientId } : {}),
          })
      );
      if (scope.current === current) window.location.assign(next.url);
    } catch (e) {
      if (scope.current === current) setError((e as Error).message);
    } finally {
      if (scope.current === current) setBusy(false);
    }
  }
  async function mutate(action: 'bind' | 'unbind') {
    if (busy || !data) return;
    const current = scope.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await request('/api/cora/client-accounts', {
        action,
        clientId,
        igUserId: selected,
        expectedBinding: data.binding
          ? { accountId: data.binding.accountId, version: data.binding.version }
          : null,
      });
      if (scope.current !== current) return;
      setData(next);
      setSelected(next.binding?.igUserId ?? '');
      setNotice(
        action === 'bind'
          ? '선택한 계정을 이 브랜드에 지정했습니다.'
          : '브랜드 연결 지정을 해제했습니다. Instagram 승인 연결은 유지됩니다.'
      );
    } catch (e) {
      if (scope.current === current) setError((e as Error).message);
    } finally {
      if (scope.current === current) setBusy(false);
    }
  }
  // Meta 앱 심사(11/1): 개인정보처리방침의 '연결 끊기'를 화면에서 바로 할 수 있게. 저장된 접근 토큰을 지운다.
  async function disconnect() {
    if (busy || !data || !selected) return;
    const account = data.accounts.find(a => a.igUserId === selected);
    if (
      !window.confirm(
        `@${account?.username ?? selected} 연결을 끊을까요? 저장된 접근 토큰을 지우고, 이 계정을 쓰던 브랜드 지정도 더는 쓸 수 없어요.`
      )
    )
      return;
    const current = scope.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request('/api/cora/connect/instagram', { action: 'disconnect', igUserId: selected });
      const next: View = await request(url);
      if (scope.current !== current) return;
      setData(next);
      setSelected(next.binding?.igUserId ?? '');
      setNotice(`@${account?.username ?? selected} 연결을 끊고 접근 토큰을 지웠어요.`);
    } catch (e) {
      if (scope.current === current) setError((e as Error).message);
    } finally {
      if (scope.current === current) setBusy(false);
    }
  }
  return (
    <section className={s.panel}>
      <h2>브랜드 Instagram 연결</h2>
      <p>
        소유자가 공식 승인으로 연결한 계정을 브랜드에 직접 지정합니다. 계정 이름으로 자동 연결하지
        않습니다. 연결 지정을 저장해도 실제 게시하거나 성과를 수집하지 않습니다.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <AccountSupport />
      {focused && !clientId && <p>상단에서 브랜드를 먼저 선택해 주세요.</p>}
      {data && (
        <>
          {data.binding ? (
            <p>
              지정 계정 @{data.binding.username} ·{' '}
              {data.binding.active ? '유효한 연결' : '연결 만료'} · 연결 v{data.binding.version} ·{' '}
              {data.binding.access === 'read'
                ? '읽기 권한 요청'
                : data.binding.access === 'manage'
                  ? '운영 권한 요청'
                  : '요청 범위 확인 필요'}
            </p>
          ) : (
            <p>이 브랜드에 지정한 계정이 없습니다.</p>
          )}
          <p>
            표시한 권한은 승인 화면에서 요청한 범위입니다. Meta의 실제 권한 허용이나 게시 가능
            여부는 별도 검증이 필요합니다.
          </p>
          {data.access === 'editor' ? (
            <p>편집자는 이 브랜드의 지정 계정만 확인할 수 있습니다. 연결 변경은 소유자가 합니다.</p>
          ) : (
            <>
              {focused && (
                <>
                  <label>
                    브랜드에 지정할 계정
                    <select
                      aria-label="브랜드에 지정할 계정"
                      disabled={busy}
                      value={selected}
                      onChange={e => setSelected(e.target.value)}
                    >
                      <option value="">계정 선택</option>
                      {data.accounts.map(a => (
                        <option
                          key={a.igUserId}
                          value={a.igUserId}
                          disabled={
                            !a.active || (!!a.boundClientId && a.boundClientId !== clientId)
                          }
                        >
                          @{a.username} · {a.igUserId}
                          {!a.active
                            ? ' · 만료'
                            : a.boundClientId && a.boundClientId !== clientId
                              ? ' · 다른 브랜드에 지정됨'
                              : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button disabled={busy || !selected} onClick={() => void mutate('bind')}>
                    선택 계정을 브랜드에 지정
                  </button>
                  {data.binding && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm('브랜드 계정 지정을 해제할까요?')) void mutate('unbind');
                      }}
                    >
                      브랜드 연결 지정 해제
                    </button>
                  )}
                  <button disabled={busy || !selected} onClick={() => void disconnect()}>
                    선택 계정 연결 끊기
                  </button>
                </>
              )}
              {!data.accounts.length && (
                <p>
                  먼저 공식 승인으로 Instagram 계정을 연결해 주세요. 비밀번호를 Cora에 입력하지
                  않습니다.
                </p>
              )}
              {setup && !setup.localConfigReady && (
                <details>
                  <summary>설정 담당자용 준비 상태</summary>
                  {setup.checks.map(c => (
                    <p key={c.id}>
                      {c.ready ? '준비됨' : '준비 필요'} · {c.label}
                      <br />
                      <small>{c.help}</small>
                    </p>
                  ))}
                </details>
              )}
              <button disabled={busy || !setup?.localConfigReady} onClick={() => void connect()}>
                Instagram 읽기 권한 연결
              </button>
            </>
          )}
          <button
            disabled={busy}
            onClick={() => {
              if (busy) return;
              const current = scope.current;
              setBusy(true);
              setError('');
              void (async () => {
                try {
                  const v = await request(focused ? url : '/api/cora/connect/instagram?status=1');
                  const next: View = focused ? v : { ...data, accounts: v.accounts };
                  const ready =
                    next.access === 'owner'
                      ? await request('/api/cora/connect/instagram?setup=1')
                      : null;
                  if (scope.current !== current) return;
                  setData(next);
                  setSetup(ready);
                  setSelected(next.binding?.igUserId ?? '');
                } catch (e) {
                  if (scope.current === current) {
                    setData(null);
                    setSetup(null);
                    setError((e as Error).message);
                  }
                } finally {
                  if (scope.current === current) setBusy(false);
                }
              })();
            }}
          >
            계정 연결 새로고침
          </button>
        </>
      )}
    </section>
  );
}
