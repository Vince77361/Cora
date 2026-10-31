'use client';
// 자동 게시 화면(유비 10/30): 자동 준비가 만든 초안 → 사람 승인 → 정한 시각에 Instagram(또는 시험 모드)으로 게시.
import React, { useCallback, useEffect, useState } from 'react';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { initialClient, withClient } from '@/lib/navigation/client-choice';
import s from './autopost.module.css';
import { toErrorMessage } from '@/lib/http/errors';

type Account = { igUserId: string; username: string; active: boolean; canPublish: boolean };
type Plan = {
  queueId: string;
  state: string;
  live: boolean;
  scheduledLocal: string;
  accountLabel: string;
  title: string;
  publicUrl: string | null;
  attempts: number;
};
type State = {
  settings: { enabled: boolean; igUserId: string | null; time: string; allowLive: boolean };
  accounts: Account[];
  gate: { live: boolean; reasons: string[] };
  plans: Plan[];
  preparation: { enabled: boolean; cadence: 'daily' | 'weekly'; nextAt: string };
  running: boolean;
};
type Client = { id: string; name: string };

const STATE_LABEL: Record<string, string> = {
  queued: '예약됨',
  submitting: '올리는 중',
  submitted: 'Instagram 처리 중',
  scheduled: '예약됨',
  published: '게시됨',
  failed: '실패',
  unknown: '확인 필요',
  blocked: '승인이 바뀌어 멈춤',
  cancelled: '취소됨',
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(toErrorMessage(d, '요청을 처리하지 못했습니다.'));
  return d as T;
}
const post = (body: unknown) =>
  call<State>('/api/cora/autopost', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

export function AutopostPage() {
  const [clients, setClients] = useState<Client[] | null>(null),
    [clientId, setClientId] = useState(''),
    [st, setSt] = useState<State | null>(null);
  // 브랜드 문맥 하나로(10/31): 주소의 ?clientId로 시작하고, 바꾸면 주소와 위 브랜드 표시도 같이 바뀐다.
  const chooseClient = (id: string) => {
    setClientId(id);
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + withClient(window.location.search, id)
    );
  };
  const [draft, setDraft] = useState<State['settings'] | null>(null),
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
    call<State>(`/api/cora/autopost?clientId=${encodeURIComponent(clientId)}`)
      .then(d => {
        setSt(d);
        setDraft(d.settings);
        setError('');
      })
      .catch(e => {
        setSt(null);
        setError(e.message);
      });
  }, [clientId]);
  useEffect(load, [load]);
  // 화면을 열어 두면 예약 상태를 30초마다 다시 읽는다.
  useEffect(() => {
    if (!clientId) return;
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [clientId, load]);

  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const d = await post({ clientId, ...body });
      setSt(d);
      setDraft(d.settings);
      setNote(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const chosen = st?.accounts.find(a => a.igUserId === draft?.igUserId);

  return (
    <div className={s.shell}>
      <main className={s.page}>
        <header className={s.head}>
          <h1>자동 게시</h1>
          <p className={s.muted}>
            승인한 콘텐츠를 정한 시각에 Instagram에 올려요. 승인하지 않은 초안은 올라가지 않아요.
          </p>
          <div className={s.steps} aria-label="자동 게시 순서">
            <span>① 자동 준비가 초안을 만듦</span>→<span>② 검토에서 승인</span>→
            <span>③ 여기서 예약</span>→<span>④ 정한 시각에 게시</span>
          </div>
        </header>
        {clients && clients.length === 0 && (
          <section className={`${s.panel} ${s.empty}`}>
            <h2>먼저 브랜드를 등록해 주세요</h2>
            <p className={s.muted}>
              브랜드를 등록하고 콘텐츠를 승인하면, 여기서 자동 게시를 설정할 수 있어요.
            </p>
            <a href="/studio?view=clients">브랜드 등록하기</a>
          </section>
        )}
        {!!clients?.length && (
          <label className={s.field} style={{ maxWidth: 360 }}>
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
        {st && draft && (
          <>
            <section className={s.panel} aria-label="지금 상태">
              <div className={s.row}>
                <span
                  className={`${s.badge} ${!draft.enabled ? s.off : st.gate.live ? s.live : s.test}`}
                >
                  {!draft.enabled ? '꺼짐' : st.gate.live ? '실제 게시' : '시험 모드'}
                </span>
                <span className={s.muted}>
                  {st.running
                    ? '서버에서 예약 게시가 돌고 있어요.'
                    : '자동 게시가 아직 켜지지 않았어요. 예약은 저장되지만 정한 시각이 돼도 올라가지 않아요. 운영자에게 켜 달라고 요청해 주세요.'}
                </span>
              </div>
              {draft.enabled && !st.gate.live && (
                <div>
                  <p className={s.muted}>
                    시험 모드에서는 Instagram에 올리지 않고 게시 과정만 흉내 내요. 실제 게시가
                    되려면:
                  </p>
                  <ul>
                    {st.gate.reasons.map(r => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className={s.panel} aria-label="자동 게시 설정">
              <h2>설정</h2>
              {st.accounts.length === 0 ? (
                <p className={s.notice}>
                  연결된 Instagram 계정이 없어요. <a href="/studio?view=connections">계정 연결</a>
                  에서 먼저 연결해 주세요.
                </p>
              ) : (
                <>
                  <label className={s.check}>
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      disabled={busy}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          enabled: e.target.checked,
                          igUserId: draft.igUserId ?? st.accounts[0].igUserId,
                        })
                      }
                    />
                    승인되면 자동으로 예약하기
                  </label>
                  <div className={s.row}>
                    <label className={s.field}>
                      게시할 계정
                      <select
                        value={draft.igUserId ?? ''}
                        disabled={busy}
                        onChange={e => setDraft({ ...draft, igUserId: e.target.value || null })}
                      >
                        <option value="">고르기</option>
                        {st.accounts.map(a => (
                          <option key={a.igUserId} value={a.igUserId}>
                            @{a.username}
                            {a.active ? '' : ' · 연결 만료'}
                            {a.canPublish ? '' : ' · 게시 권한 없음'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={s.field}>
                      게시 시각
                      <input
                        type="time"
                        value={draft.time}
                        disabled={busy}
                        onChange={e => setDraft({ ...draft, time: e.target.value })}
                      />
                    </label>
                  </div>
                  <p className={s.muted}>
                    게시 날짜는 주간 계획에서 그 콘텐츠를 놓은 날이에요. 주간 계획에 없으면 승인한
                    다음 날이에요.
                  </p>
                  <label className={s.check}>
                    <input
                      type="checkbox"
                      checked={draft.allowLive}
                      disabled={busy}
                      onChange={e => setDraft({ ...draft, allowLive: e.target.checked })}
                    />
                    <span>
                      실제로 Instagram에 올리기 허용{' '}
                      <span className={s.muted}>
                        — 끄면 시험 모드로만 돌아요.
                        {chosen && !chosen.canPublish
                          ? ' 이 계정은 게시 권한 없이 연결돼 있어요.'
                          : ''}
                      </span>
                    </span>
                  </label>
                  <div>
                    <button
                      type="button"
                      className={`${s.btn} ${s.primary}`}
                      disabled={busy}
                      onClick={() =>
                        void act({ action: 'save-settings', settings: draft }, '설정을 저장했어요.')
                      }
                    >
                      설정 저장
                    </button>
                  </div>
                </>
              )}
            </section>

            <section className={s.panel} aria-label="콘텐츠 자동 준비">
              <h2>콘텐츠 자동 준비</h2>
              <p>
                {st.preparation.enabled ? (
                  <>
                    {st.preparation.cadence === 'daily' ? '매일' : '매주'} AI가 초안을 만들어 검토
                    대기로 둬요. 다음 준비:{' '}
                    <b className={s.num}>
                      {st.preparation.nextAt
                        ? new Date(st.preparation.nextAt).toLocaleString('ko-KR', {
                            timeZone: 'Asia/Seoul',
                          })
                        : '정해지지 않음'}
                    </b>
                  </>
                ) : (
                  '꺼져 있어요. 켜면 정한 주기마다 AI가 초안을 만들어 검토 대기로 둬요.'
                )}
              </p>
              <p>
                <a href="/prepare">자동 준비 설정 열기</a>
              </p>
            </section>

            <section className={s.panel} aria-label="예약 목록">
              <h2>예약 {st.plans.length ? `· ${st.plans.length}건` : ''}</h2>
              {st.plans.length === 0 ? (
                <p className={s.muted}>
                  아직 예약이 없어요. 자동 게시를 켠 뒤 검토에서 승인하면 여기에 생겨요.
                </p>
              ) : (
                <div className={s.wrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th>게시 시각</th>
                        <th>콘텐츠</th>
                        <th>계정</th>
                        <th>방식</th>
                        <th>상태</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {st.plans.map(p => (
                        <tr key={p.queueId}>
                          <td className={s.num}>{p.scheduledLocal}</td>
                          <td>{p.title || '(제목 없음)'}</td>
                          <td>{p.accountLabel}</td>
                          <td>
                            <span className={`${s.badge} ${p.live ? s.live : s.test}`}>
                              {p.live ? '실제 게시' : '시험'}
                            </span>
                          </td>
                          <td
                            className={
                              p.state === 'failed' || p.state === 'unknown' ? s.danger : undefined
                            }
                          >
                            {STATE_LABEL[p.state] ?? p.state}
                            {p.state === 'published' && p.publicUrl && p.live && (
                              <>
                                {' '}
                                ·{' '}
                                <a href={p.publicUrl} target="_blank" rel="noreferrer">
                                  게시물 보기
                                </a>
                              </>
                            )}
                          </td>
                          <td>
                            {p.state === 'queued' && (
                              <button
                                type="button"
                                className={s.btn}
                                disabled={busy}
                                onClick={() =>
                                  void act(
                                    { action: 'cancel', queueId: p.queueId },
                                    '예약을 취소했어요.'
                                  )
                                }
                              >
                                취소
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
