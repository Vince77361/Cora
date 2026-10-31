'use client';
// 만들기 첫 화면(11/1 새 뼈대): 브랜드를 고르고 카드뉴스·영상 중 무엇을 만들지 고른다.
// 예전 '자동 준비' 화면은 기획 흐름이 지워지면서 쓸 수 없게 되어 이 화면으로 바꿨다.
import { useEffect, useMemo, useState } from 'react';
import { ContentChooser } from './content-chooser';
import { MoneyBudgetPanel } from './money-budget-panel';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { initialClient, withClient } from '@/lib/navigation/client-choice';
import { useSession } from '@/hooks/use-session';
import { useClients } from '@/features/brands';
import { Select } from '@/components/ui/select';

type Status = 'loading' | 'signed-out' | 'ready' | 'error';

export function MakeHome() {
  const session = useSession(),
    userId = session.data?.user?.id ?? '',
    clientsQuery = useClients(session.data?.user?.id),
    clients = useMemo(() => clientsQuery.data ?? [], [clientsQuery.data]);
  const [clientId, setClientId] = useState('');
  const status: Status = session.isError
    ? 'error'
    : session.isPending
      ? 'loading'
      : !session.data?.user
        ? 'signed-out'
        : clientsQuery.isError
          ? 'error'
          : clientsQuery.isPending
            ? 'loading'
            : 'ready';
  useEffect(() => {
    if (clientsQuery.data)
      setClientId(c => c || initialClient(clientsQuery.data, window.location.search));
  }, [clientsQuery.data]);

  useCoraNavigationScope({
    clientId: status === 'ready' ? clientId : null,
    name: clients.find(c => c.id === clientId)?.name ?? '',
    section: 'content',
    blocked: false,
  });

  function choose(id: string) {
    setClientId(id);
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + withClient(window.location.search, id)
    );
  }

  return (
    <main className="prep mx-auto max-w-7xl px-5 py-8">
      <header className="mb-6">
        <h1 className="text-3xl font-bold">만들기</h1>
        <p className="mt-3 text-slate-600">
          브랜드 자료를 넣으면 카드뉴스나 릴스 초안이 만들어져요. 마음에 드는 초안을 골라
          다듬으세요.
        </p>
      </header>
      {status === 'loading' && <p role="status">불러오는 중이에요.</p>}
      {status === 'error' && (
        <p role="alert">브랜드를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</p>
      )}
      {status === 'signed-out' && (
        <section>
          <h2>로그인하고 시작해요</h2>
          <p>계정이 있어야 만든 것을 저장하고 다시 열 수 있어요.</p>
          <a className="cta primary" href="/studio">
            로그인·가입하기
          </a>
        </section>
      )}
      {status === 'ready' && (
        <>
          <ContentChooser clientId={clientId} />
          <div className="mb-5 mt-5 flex flex-wrap items-center gap-3">
            <label className="prep-brand">
              브랜드
              <Select
                aria-label="만들 브랜드"
                value={clientId}
                onChange={e => choose(e.target.value)}
              >
                {clients.length === 0 && <option value="">아직 등록한 브랜드가 없어요</option>}
                {clients.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.access === 'editor' ? ' · 공유' : ''}
                  </option>
                ))}
              </Select>
            </label>
            <a href={'/studio?view=clients' + (clientId ? '&clientId=' + clientId : '')}>
              브랜드 등록·수정
            </a>
          </div>
          {userId && (
            <details className="prep-utility">
              <summary>내 계정 AI 비용 기록</summary>
              <MoneyBudgetPanel
                key={userId}
                actorId={userId}
                onIdentityLost={() => window.location.reload()}
              />
            </details>
          )}
        </>
      )}
    </main>
  );
}
