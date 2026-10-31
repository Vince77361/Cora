'use client';
// 자동 게시 화면(유비 10/30): 자동 준비가 만든 초안 → 사람 승인 → 정한 시각에 Instagram(또는 시험 모드)으로 게시.
import React, { useEffect, useState } from 'react';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { initialClient, withClient } from '@/lib/navigation/client-choice';
import { toErrorMessage } from '@/lib/http/errors';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { notify } from '@/lib/notify';
import { autopostSettingsSchema, type AutopostSettingsValues } from '../schemas/autopost';
import { useSession } from '@/hooks/use-session';
import { useClients } from '@/features/brands';
import {
  useAutopost,
  useAutopostMutation,
  type AutopostState as State,
} from '../hooks/use-autopost';
import { Select } from '@/components/ui/select';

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

export function AutopostPage() {
  const userId = useSession().data?.user?.id;
  const clientsQuery = useClients(userId);
  const clients = clientsQuery.data ?? null;
  const [clientId, setClientId] = useState('');
  // 브랜드 문맥 하나로(10/31): 주소의 ?clientId로 시작하고, 바꾸면 주소와 위 브랜드 표시도 같이 바뀐다.
  const chooseClient = (id: string) => {
    setClientId(id);
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + withClient(window.location.search, id)
    );
  };
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useCoraNavigationScope({
    clientId: clientId || null,
    name: clients?.find(c => c.id === clientId)?.name ?? '',
    section: 'results',
    blocked: busy,
  });
  useEffect(() => {
    if (clients) setClientId(c => c || initialClient(clients, window.location.search));
  }, [clients]);
  const autopost = useAutopost(userId, clientId),
    st: State | null = autopost.data ?? null,
    mutation = useAutopostMutation(userId, clientId);
  // 설정 입력칸은 서버 값을 기준으로 한다(서버 값이 바뀔 때만 입력칸이 새로 맞춰진다).
  const form = useForm<AutopostSettingsValues>({
    resolver: zodResolver(autopostSettingsSchema),
    values: autopost.data?.settings,
  });
  const watched = form.watch();
  // 입력칸이 서버 값으로 채워지기 전 한 번은 서버 값을 그대로 보여 준다.
  const draft: AutopostSettingsValues | undefined =
    watched.time !== undefined ? watched : autopost.data?.settings;
  useEffect(() => {
    const failure = clientsQuery.error ?? autopost.error;
    if (failure) setError(toErrorMessage(failure, '요청을 처리하지 못했습니다.'));
    else if (autopost.isSuccess) setError('');
  }, [clientsQuery.error, autopost.error, autopost.isSuccess]);

  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError('');
    try {
      await mutation.mutateAsync(body);
      notify.success(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const chosen = st?.accounts.find(a => a.igUserId === draft?.igUserId);

  return (
    <div className="autopost-shell">
      <main className="autopost-page">
        <header className="autopost-head">
          <h1>자동 게시</h1>
          <p className="autopost-muted">
            승인한 콘텐츠를 정한 시각에 Instagram에 올려요. 승인하지 않은 초안은 올라가지 않아요.
          </p>
          <div className="autopost-steps" aria-label="자동 게시 순서">
            <span>① 자동 준비가 초안을 만듦</span>→<span>② 검토에서 승인</span>→
            <span>③ 여기서 예약</span>→<span>④ 정한 시각에 게시</span>
          </div>
        </header>
        {clients && clients.length === 0 && (
          <section className={`autopost-panel autopost-empty`}>
            <h2>먼저 브랜드를 등록해 주세요</h2>
            <p className="autopost-muted">
              브랜드를 등록하고 콘텐츠를 승인하면, 여기서 자동 게시를 설정할 수 있어요.
            </p>
            <a href="/studio?view=clients">브랜드 등록하기</a>
          </section>
        )}
        {!!clients?.length && (
          <label className="autopost-field" style={{ maxWidth: 360 }}>
            브랜드
            <Select value={clientId} onChange={e => chooseClient(e.target.value)} disabled={busy}>
              {(clients ?? []).map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {error && (
          <p className="autopost-notice" role="alert">
            {error}
          </p>
        )}
        {st && draft && (
          <>
            <section className="autopost-panel" aria-label="지금 상태">
              <div className="autopost-row">
                <span
                  className={`autopost-badge ${!draft.enabled ? 'autopost-off' : st.gate.live ? 'autopost-live' : 'autopost-test'}`}
                >
                  {!draft.enabled ? '꺼짐' : st.gate.live ? '실제 게시' : '시험 모드'}
                </span>
                <span className="autopost-muted">
                  {st.running
                    ? '서버에서 예약 게시가 돌고 있어요.'
                    : '자동 게시가 아직 켜지지 않았어요. 예약은 저장되지만 정한 시각이 돼도 올라가지 않아요. 운영자에게 켜 달라고 요청해 주세요.'}
                </span>
              </div>
              {draft.enabled && !st.gate.live && (
                <div>
                  <p className="autopost-muted">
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

            <section className="autopost-panel" aria-label="자동 게시 설정">
              <h2>설정</h2>
              {st.accounts.length === 0 ? (
                <p className="autopost-notice">
                  연결된 Instagram 계정이 없어요. <a href="/studio?view=connections">계정 연결</a>
                  에서 먼저 연결해 주세요.
                </p>
              ) : (
                <>
                  <Form {...form}>
                    <form
                      noValidate
                      onSubmit={form.handleSubmit(
                        v =>
                          void act({ action: 'save-settings', settings: v }, '설정을 저장했어요.')
                      )}
                    >
                      <FormField
                        control={form.control}
                        name="enabled"
                        render={({ field }) => (
                          <FormItem className="contents">
                            <label className="autopost-check">
                              <FormControl>
                                <input
                                  type="checkbox"
                                  checked={field.value}
                                  disabled={busy}
                                  ref={field.ref}
                                  onBlur={field.onBlur}
                                  onChange={e => {
                                    field.onChange(e.target.checked);
                                    if (e.target.checked && !form.getValues('igUserId'))
                                      form.setValue('igUserId', st.accounts[0].igUserId);
                                  }}
                                />
                              </FormControl>
                              승인되면 자동으로 예약하기
                            </label>
                          </FormItem>
                        )}
                      />
                      <div className="autopost-row">
                        <FormField
                          control={form.control}
                          name="igUserId"
                          render={({ field }) => (
                            <FormItem className="contents">
                              <label className="autopost-field">
                                게시할 계정
                                <FormControl>
                                  <Select
                                    value={field.value ?? ''}
                                    disabled={busy}
                                    onChange={e => field.onChange(e.target.value || null)}
                                    onBlur={field.onBlur}
                                    ref={field.ref}
                                  >
                                    <option value="">고르기</option>
                                    {st.accounts.map(a => (
                                      <option key={a.igUserId} value={a.igUserId}>
                                        @{a.username}
                                        {a.active ? '' : ' · 연결 만료'}
                                        {a.canPublish ? '' : ' · 게시 권한 없음'}
                                      </option>
                                    ))}
                                  </Select>
                                </FormControl>
                              </label>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="time"
                          render={({ field }) => (
                            <FormItem className="contents">
                              <label className="autopost-field">
                                게시 시각
                                <FormControl>
                                  <input {...field} type="time" disabled={busy} />
                                </FormControl>
                              </label>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                      <p className="autopost-muted">
                        게시 날짜는 주간 계획에서 그 콘텐츠를 놓은 날이에요. 주간 계획에 없으면
                        승인한 다음 날이에요.
                      </p>
                      <FormField
                        control={form.control}
                        name="allowLive"
                        render={({ field }) => (
                          <FormItem className="contents">
                            <label className="autopost-check">
                              <FormControl>
                                <input
                                  type="checkbox"
                                  checked={field.value}
                                  disabled={busy}
                                  ref={field.ref}
                                  onBlur={field.onBlur}
                                  onChange={e => field.onChange(e.target.checked)}
                                />
                              </FormControl>
                              <span>
                                실제로 Instagram에 올리기 허용{' '}
                                <span className="autopost-muted">
                                  — 끄면 시험 모드로만 돌아요.
                                  {chosen && !chosen.canPublish
                                    ? ' 이 계정은 게시 권한 없이 연결돼 있어요.'
                                    : ''}
                                </span>
                              </span>
                            </label>
                          </FormItem>
                        )}
                      />
                      <div>
                        <button
                          type="submit"
                          className={`autopost-btn autopost-primary`}
                          disabled={busy}
                        >
                          설정 저장
                        </button>
                      </div>
                    </form>
                  </Form>
                </>
              )}
            </section>

            <section className="autopost-panel" aria-label="콘텐츠 자동 준비">
              <h2>콘텐츠 자동 준비</h2>
              <p>
                {st.preparation.enabled ? (
                  <>
                    {st.preparation.cadence === 'daily' ? '매일' : '매주'} AI가 초안을 만들어 검토
                    대기로 둬요. 다음 준비:{' '}
                    <b className="autopost-num">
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

            <section className="autopost-panel" aria-label="예약 목록">
              <h2>예약 {st.plans.length ? `· ${st.plans.length}건` : ''}</h2>
              {st.plans.length === 0 ? (
                <p className="autopost-muted">
                  아직 예약이 없어요. 자동 게시를 켠 뒤 검토에서 승인하면 여기에 생겨요.
                </p>
              ) : (
                <div className="autopost-wrap">
                  <table className="autopost-table">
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
                          <td className="autopost-num">{p.scheduledLocal}</td>
                          <td>{p.title || '(제목 없음)'}</td>
                          <td>{p.accountLabel}</td>
                          <td>
                            <span
                              className={`autopost-badge ${p.live ? 'autopost-live' : 'autopost-test'}`}
                            >
                              {p.live ? '실제 게시' : '시험'}
                            </span>
                          </td>
                          <td
                            className={
                              p.state === 'failed' || p.state === 'unknown'
                                ? 'autopost-danger'
                                : undefined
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
                                className="autopost-btn"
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
