'use client';
// 인플루언서 성과 추적 대시보드(유비 10/30): 협업 게시물 링크를 넣으면 성과를 평소 대비로 계속 모아 보여 준다.
// 화면을 열어 두면 60초마다 저장된 값을 다시 읽는다(외부 호출은 서버 갱신 주기와 '지금 새로고침'만).
import React, { useCallback, useEffect, useState } from 'react';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { initialClient, withClient } from '@/lib/navigation/client-choice';
import s from './tracking.module.css';
import { compact, type Metrics } from '@/features/tracking/utils/model';
import { toErrorMessage } from '@/lib/http/errors';

type Post = {
  id: string;
  shortcode: string;
  url: string;
  username: string;
  postedAt: string | null;
  source: 'public' | 'connected' | null;
  status: string;
  error: string | null;
  lastPolledAt: string | null;
  nextPollAt: string | null;
  latest: Metrics | null;
  baseline: number | null;
  multiple: number | null;
  series: { at: string; views: number | null; likes: number | null }[];
};
type Group = {
  id: string;
  name: string;
  posts: Post[];
  totals: Metrics;
  connections: {
    id: string;
    username: string;
    connectedAt: string;
    active: boolean;
    insights: boolean;
  }[];
  invites: { path: string; expiresAt: string }[];
};
type State = {
  groups: Group[];
  calls: { used: number; limit: number };
  keyReady: boolean;
  running: boolean;
};
type Client = { id: string; name: string };

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';
const STATUS: Record<string, string> = {
  active: '추적 중',
  done: '추적 끝(30일)',
  limit: '오늘 한도로 내일 이어서',
  waiting: '서버 설정 기다림',
  error: '수집 문제',
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(toErrorMessage(d, '요청을 처리하지 못했습니다.'));
  return d as T;
}

/** 조회 추이 작은 그래프. 점이 하나면 그리지 않는다. */
function Spark({ series }: { series: Post['series'] }) {
  const pts = series.filter(p => p.views !== null) as { at: string; views: number }[];
  if (pts.length < 2) return <span className={s.muted}>추이는 두 번째 수집부터 보여요.</span>;
  const W = 360,
    H = 44,
    t0 = Date.parse(pts[0].at),
    t1 = Date.parse(pts.at(-1)!.at),
    max = Math.max(...pts.map(p => p.views)),
    min = Math.min(...pts.map(p => p.views));
  const xy = pts.map(p => [
    ((Date.parse(p.at) - t0) / Math.max(1, t1 - t0)) * (W - 8) + 4,
    H - 4 - ((p.views - min) / Math.max(1, max - min)) * (H - 8),
  ]);
  return (
    <svg
      className={s.spark}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`조회 추이: ${compact(pts[0].views)}에서 ${compact(pts.at(-1)!.views)}`}
    >
      <polyline
        points={xy.map(p => p.join(',')).join(' ')}
        fill="none"
        stroke="#205b4a"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx={xy.at(-1)![0]} cy={xy.at(-1)![1]} r="3" fill="#205b4a" />
    </svg>
  );
}

export function TrackingPage() {
  const [clients, setClients] = useState<Client[] | null>(null),
    [clientId, setClientId] = useState(''),
    [st, setSt] = useState<State | null>(null),
    [groupId, setGroupId] = useState('');
  // 브랜드 문맥 하나로(10/31): 주소의 ?clientId로 시작하고, 바꾸면 주소와 위 브랜드 표시도 같이 바뀐다.
  const chooseClient = (id: string) => {
    setClientId(id);
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + withClient(window.location.search, id)
    );
  };
  const [name, setName] = useState(''),
    [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('');
  useCoraNavigationScope({
    clientId: clientId || null,
    name: clients?.find(c => c.id === clientId)?.name ?? '',
    section: 'results',
    blocked: busy,
  });
  useEffect(() => {
    call<{ clients: Client[] }>('/api/cora/clients')
      .then(d => {
        setClients(d.clients);
        setClientId(c => c || initialClient(d.clients, window.location.search));
      })
      .catch(e => setError(e.message));
  }, []);
  const load = useCallback(() => {
    if (!clientId) return;
    call<State>(`/api/cora/tracking?clientId=${encodeURIComponent(clientId)}`)
      .then(d => {
        setSt(d);
        setError('');
        setGroupId(g => (d.groups.some(x => x.id === g) ? g : (d.groups[0]?.id ?? '')));
      })
      .catch(e => {
        setSt(null);
        setError(e.message);
      });
  }, [clientId]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!clientId) return;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [clientId, load]);
  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const d = await call<State>('/api/cora/tracking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, ...body }),
      });
      setSt(d);
      setNote(done);
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  const group = st?.groups.find(g => g.id === groupId) ?? null;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <div className={s.shell}>
      <main className={s.page}>
        <header className={s.head}>
          <h1>성과 추적</h1>
          <p className={s.muted}>
            협업 크리에이터 게시물의 성과를 그 사람 평소 대비로 봐요. 게시 후 48시간은 1시간마다,
            7일까지 6시간마다, 30일까지 하루 한 번 새로 가져와요.
          </p>
        </header>
        {clients && clients.length === 0 && (
          <section className={`${s.panel} ${s.empty}`}>
            <h2>먼저 브랜드를 등록해 주세요</h2>
            <p className={s.muted}>
              브랜드를 등록하면 협업 크리에이터 게시물을 묶어 성과를 추적할 수 있어요.
            </p>
            <a href="/studio?view=clients">브랜드 등록하기</a>
          </section>
        )}
        <div className={s.row}>
          {!!clients?.length && (
            <label className={s.field} style={{ minWidth: 240 }}>
              브랜드
              <select value={clientId} onChange={e => chooseClient(e.target.value)} disabled={busy}>
                {(clients ?? []).map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {st && st.groups.length > 0 && (
            <label className={s.field} style={{ minWidth: 240 }}>
              추적 묶음
              <select value={groupId} onChange={e => setGroupId(e.target.value)} disabled={busy}>
                {st.groups.map(g => (
                  <option key={g.id} value={g.id}>
                    {g.name} · {g.posts.length}개
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error && (
          <p className={s.notice} role="alert">
            {error}
          </p>
        )}
        {note && (
          <p className={s.ok} role="status">
            {note}
          </p>
        )}
        {st && (
          <>
            <p className={s.muted}>
              {st.running
                ? '서버에서 자동 수집이 돌고 있어요.'
                : '자동 수집이 꺼져 있어요. ‘지금 새로고침’을 누르면 바로 가져와요.'}{' '}
              ·{' '}
              {st.keyReady
                ? `공개 숫자 오늘 ${st.calls.used}/${st.calls.limit}회`
                : '좋아요·조회수 같은 공개 숫자는 아직 가져올 수 없어요(운영자 설정 필요).'}
            </p>

            <section className={s.panel} aria-label="추적 묶음 만들기">
              <h2>{st.groups.length ? '새 추적 묶음' : '첫 추적 묶음 만들기'}</h2>
              <form
                className={s.row}
                onSubmit={e => {
                  e.preventDefault();
                  void act({ action: 'create-group', name }, '추적 묶음을 만들었어요.').then(d => {
                    if (d) {
                      setName('');
                      setGroupId(d.groups[0]?.id ?? '');
                    }
                  });
                }}
              >
                <label className={s.field} style={{ flex: 1, minWidth: 220 }}>
                  이름
                  <input
                    type="text"
                    value={name}
                    maxLength={40}
                    placeholder="예: 10월 시계 협찬"
                    onChange={e => setName(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <button
                  type="submit"
                  className={s.btn}
                  disabled={busy || !name.trim()}
                  style={{ alignSelf: 'flex-end' }}
                >
                  만들기
                </button>
              </form>
            </section>

            {group && (
              <>
                <section className={s.panel} aria-label="묶음 합계">
                  <h2>{group.name} · 합계</h2>
                  <div className={s.cards}>
                    {(
                      [
                        ['views', '조회'],
                        ['likes', '좋아요'],
                        ['comments', '댓글'],
                        ['reach', '도달'],
                        ['saves', '저장'],
                        ['shares', '공유'],
                      ] as const
                    ).map(([k, l]) => (
                      <div key={k} className={s.stat}>
                        <b>{compact(group.totals[k])}</b>
                        <span>
                          {l}
                          {['reach', 'saves', 'shares'].includes(k) ? ' · 연결한 계정만' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                <section className={s.panel} aria-label="게시물 추가">
                  <h2>게시물 추가</h2>
                  <form
                    className={s.row}
                    onSubmit={e => {
                      e.preventDefault();
                      void act(
                        { action: 'add-post', groupId: group.id, url },
                        '추가했어요. 곧 첫 숫자를 가져와요.'
                      ).then(d => {
                        if (d) setUrl('');
                      });
                    }}
                  >
                    <label className={s.field} style={{ flex: 1, minWidth: 260 }}>
                      Instagram 게시물·릴스 링크
                      <input
                        type="url"
                        value={url}
                        placeholder="https://www.instagram.com/reel/…"
                        onChange={e => setUrl(e.target.value)}
                        disabled={busy}
                      />
                    </label>
                    <button
                      type="submit"
                      className={`${s.btn} ${s.primary}`}
                      disabled={busy || !url.trim()}
                      style={{ alignSelf: 'flex-end' }}
                    >
                      추적 시작
                    </button>
                  </form>
                </section>

                <section className={s.panel} aria-label="게시물">
                  <h2>게시물 {group.posts.length ? `· ${group.posts.length}개` : ''}</h2>
                  {group.posts.length === 0 && (
                    <p className={s.muted}>
                      아직 없어요. 크리에이터가 올린 게시물 링크를 위에 붙여 넣어 주세요.
                    </p>
                  )}
                  {group.posts.map(p => (
                    <article key={p.id} className={s.post}>
                      <div className={s.postHead}>
                        <div className={s.row}>
                          <b>{p.username ? `@${p.username}` : p.shortcode}</b>
                          <span
                            className={`${s.badge} ${p.source === 'connected' ? s.live : p.source ? s.test : s.off}`}
                          >
                            {p.source === 'connected'
                              ? '연결 인사이트'
                              : p.source === 'public'
                                ? '공개 숫자'
                                : '수집 전'}
                          </span>
                          <span className={p.status === 'error' ? s.danger : s.muted}>
                            {STATUS[p.status] ?? p.status}
                          </span>
                        </div>
                        <div className={s.row}>
                          <button
                            type="button"
                            className={s.btn}
                            disabled={busy}
                            onClick={() =>
                              void act({ action: 'refresh', postId: p.id }, '새로 가져왔어요.')
                            }
                          >
                            지금 새로고침
                          </button>
                          <a href={p.url} target="_blank" rel="noreferrer">
                            원본
                          </a>
                          <button
                            type="button"
                            className={s.btn}
                            disabled={busy}
                            onClick={() =>
                              void act({ action: 'remove-post', postId: p.id }, '추적에서 뺐어요.')
                            }
                          >
                            빼기
                          </button>
                        </div>
                      </div>
                      {p.error && <p className={s.notice}>{p.error}</p>}
                      {p.latest && (
                        <div className={s.metrics}>
                          <span>
                            조회 <b>{compact(p.latest.views)}</b>
                          </span>
                          <span>
                            좋아요 <b>{compact(p.latest.likes)}</b>
                          </span>
                          <span>
                            댓글 <b>{compact(p.latest.comments)}</b>
                          </span>
                          {p.source === 'connected' && (
                            <>
                              <span>
                                도달 <b>{compact(p.latest.reach)}</b>
                              </span>
                              <span>
                                저장 <b>{compact(p.latest.saves)}</b>
                              </span>
                              <span>
                                공유 <b>{compact(p.latest.shares)}</b>
                              </span>
                            </>
                          )}
                          {p.multiple !== null ? (
                            <span className={s.multiple}>평소의 {p.multiple}배</span>
                          ) : (
                            <span className={s.muted}>
                              평소 기준{' '}
                              {p.baseline === null
                                ? '판정 전(릴스 5개 이상 필요)'
                                : compact(p.baseline)}
                            </span>
                          )}
                        </div>
                      )}
                      <Spark series={p.series} />
                      <p className={s.muted}>
                        게시 {when(p.postedAt)} · 마지막 수집 {when(p.lastPolledAt)} · 다음 수집{' '}
                        {p.nextPollAt ? when(p.nextPollAt) : '없음'}
                      </p>
                    </article>
                  ))}
                </section>

                <section className={s.panel} aria-label="크리에이터 연결">
                  <h2>
                    크리에이터 계정 연결 <span className={s.muted}>(선택)</span>
                  </h2>
                  <p className={s.muted}>
                    공개 숫자로는 조회·좋아요·댓글만 보여요. 크리에이터가 링크로 계정을 연결하면
                    도달·저장·공유까지 정확히 볼 수 있어요. 크리에이터는 Cora에 가입하지 않아도
                    되고, 게시 권한은 받지 않아요.
                  </p>
                  {group.connections.length > 0 && (
                    <ul>
                      {group.connections.map(c => (
                        <li key={c.id}>
                          @{c.username} · {c.active ? '연결됨' : '연결 만료'} ·{' '}
                          {when(c.connectedAt)}{' '}
                          <button
                            type="button"
                            className={s.btn}
                            disabled={busy}
                            onClick={() =>
                              void act(
                                {
                                  action: 'remove-connection',
                                  groupId: group.id,
                                  connectionId: c.id,
                                },
                                '연결을 지웠어요.'
                              )
                            }
                          >
                            지우기
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {group.invites.map(i => (
                    <div key={i.path} className={s.row}>
                      <span className={s.copy}>
                        {origin}
                        {i.path}
                      </span>
                      <button
                        type="button"
                        className={s.btn}
                        onClick={() => {
                          void navigator.clipboard?.writeText(origin + i.path).then(
                            () => setNote('링크를 복사했어요.'),
                            () => setNote('링크를 길게 눌러 직접 복사해 주세요.')
                          );
                        }}
                      >
                        복사
                      </button>
                      <span className={s.muted}>{when(i.expiresAt)}까지</span>
                    </div>
                  ))}
                  <div>
                    <button
                      type="button"
                      className={s.btn}
                      disabled={busy}
                      onClick={() =>
                        void act(
                          { action: 'create-invite', groupId: group.id },
                          '연결 링크를 만들었어요. 크리에이터에게 보내 주세요.'
                        )
                      }
                    >
                      연결 링크 만들기(7일)
                    </button>
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
