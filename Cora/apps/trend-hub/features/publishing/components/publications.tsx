'use client';
import { useState, useEffect } from 'react';
import s from '@/components/ui/workbench.module.css';
import { ScheduledJobs, schedulerApi } from './scheduler';
import { toErrorMessage } from '@/lib/http/errors';
type Job = {
  reviewId: string;
  id: string;
  version: number;
  currentVersion: number;
  accountLabel: string;
  scheduledAt: string;
  status: string;
  effectiveStatus: string;
  title: string;
  brand: string;
  caption: string;
};
type Approval = {
  client_id?: string | null;
  id: string;
  owner_id: string;
  effectiveStatus: string;
  version: number;
  brand?: string;
  title?: string;
};
type Simulation = { id: string; draft_id: string | null; state: string; attempts: number };
type History = {
  id: string;
  fromQueueId: string;
  fromDraftId: string | null;
  fromScheduledAt: string | null;
  toDraftId: string;
  toScheduledAt: string | null;
  toStatus: string | null;
};
const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '시각 미정';
const simLabel: Record<string, string> = {
  queued: '실행 대기',
  submitting: '모의 접수 중',
  submitted: '모의 접수됨',
  scheduled: '모의 예약됨',
  published: '모의 완료 (실제 게시 아님)',
  failed: '모의 실패',
  unknown: '결과 불명 · 재전송 안 함',
  blocked: '승인 변경으로 중단',
  cancelled: '취소됨',
};
const label: Record<string, string> = {
  awaiting_connection: '계정·미디어 연결 대기',
  needs_review: '재검토 필요',
  cancelled: '취소됨',
};
export function PublicationDesk({
  userId,
  focused = false,
  clientId = '',
}: {
  userId: string;
  focused?: boolean;
  clientId?: string;
}) {
  const [simulations, setSimulations] = useState<Simulation[]>([]),
    [schedulerKey, setSchedulerKey] = useState(0);
  const [jobs, setJobs] = useState<Job[]>([]),
    [approvals, setApprovals] = useState<Approval[]>([]),
    [reviewId, setReviewId] = useState(''),
    [account, setAccount] = useState(''),
    [time, setTime] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [cReview, setCReview] = useState(''),
    [cAccount, setCAccount] = useState(''),
    [cTime, setCTime] = useState(''),
    [cNote, setCNote] = useState(''),
    [cJob, setCJob] = useState(false),
    [rtimes, setRtimes] = useState<Record<string, string>>({}),
    [history, setHistory] = useState<History[]>([]);
  async function api(data?: Record<string, unknown>) {
    const r = await fetch('/api/cora/publications', {
      method: data ? 'POST' : 'GET',
      headers: data ? { 'Content-Type': 'application/json' } : undefined,
      body: data ? JSON.stringify(data) : undefined,
    });
    const v = await r.json();
    if (!r.ok) throw new Error(toErrorMessage(v));
    return v;
  }
  async function simulation(data?: Record<string, unknown>) {
    const r = await fetch('/api/cora/publications/simulation', {
      method: data ? 'POST' : 'GET',
      headers: data ? { 'Content-Type': 'application/json' } : undefined,
      body: data ? JSON.stringify(data) : undefined,
    });
    const v = await r.json();
    if (!r.ok) throw new Error(toErrorMessage(v));
    return v;
  }
  async function refresh() {
    const [pub, res] = await Promise.all([api(), fetch('/api/cora/reviews')]);
    if (!res.ok) throw new Error('검토 목록을 불러오지 못했습니다.');
    const reviews = await res.json();
    reviews.reviews = reviews.reviews.filter(
      (r: Approval) => !clientId || r.client_id === clientId
    );
    setJobs(
      pub.publications.filter(
        (p: Job) => !clientId || reviews.reviews.some((r: Approval) => r.id === p.reviewId)
      )
    );
    setHistory(pub.republished ?? []);
    setSimulations(focused ? [] : (await simulation()).jobs);
    setApprovals(
      reviews.reviews.filter(
        (r: Approval) => r.owner_id === userId && r.effectiveStatus === 'approved'
      )
    );
  }
  useEffect(() => {
    void refresh().catch(e => setError(e.message));
  }, []);
  async function run(f: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.root}>
      <h1>게시 준비함</h1>
      <p className={s.warning}>
        이 준비함은 승인 버전과 게시 의도를 보관합니다. Instagram 연결은 별도 화면에서 진행하며 이
        준비함의 실제 전송은 아직 연결하지 않았습니다. 승인한 콘텐츠 버전과 게시 의도를 저장합니다.
        예정 시각을 적어도 자동 게시되지 않습니다.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button disabled={busy} onClick={() => void run(refresh)}>
        게시 준비 새로고침
      </button>
      <div className={s.grid}>
        <section className={s.panel}>
          <h2>승인한 콘텐츠로 준비</h2>
          <label>
            승인된 저장 버전
            <select
              aria-label="승인된 저장 버전"
              value={reviewId}
              onChange={e => setReviewId(e.target.value)}
            >
              <option value="">검토자가 승인한 콘텐츠 선택</option>
              {approvals.map(r => (
                <option key={r.id} value={r.id}>
                  {r.brand} · {r.title} · v{r.version}
                </option>
              ))}
            </select>
          </label>
          <label>
            게시 대상 계정 메모
            <input
              aria-label="게시 대상 계정 메모"
              maxLength={100}
              value={account}
              onChange={e => setAccount(e.target.value)}
              placeholder="예: 책방 Instagram (연결 전 메모)"
            />
          </label>
          <label>
            희망 게시 시각
            <input
              aria-label="희망 게시 시각"
              type="datetime-local"
              value={time}
              onChange={e => setTime(e.target.value)}
            />
          </label>
          <p>
            시각은 현재 기기의 시간대로 입력하며 UTC로 저장합니다. 빈칸이면 시각 미정입니다. 계정
            메모는 실제 SNS 계정 ID가 아닙니다.
          </p>
          <button
            disabled={busy || !reviewId || !account.trim()}
            className={s.primary}
            onClick={() =>
              void run(async () => {
                await api({
                  action: 'prepare',
                  reviewId,
                  accountLabel: account,
                  scheduledAt: time ? new Date(time).toISOString() : '',
                });
                await refresh();
                setNotice('승인 버전으로 게시 준비를 저장했습니다. 외부 전송은 하지 않았습니다.');
              })
            }
          >
            승인본으로 게시 준비 저장
          </button>
          {!approvals.length && <p>먼저 작업을 저장하고 다른 계정의 검토 승인을 받아 주세요.</p>}
        </section>
        {!focused && (
          <section className={s.panel}>
            <h2>새 예약 작성</h2>
            <p>
              승인된 검토 하나를 골라 채널 이름과 한국 시간(Asia/Seoul)을 정하면 게시 준비, 달력
              항목, 선택하면 모의 큐 자동 진행 예약까지 한 번에 만듭니다. 실제 SNS에는 게시되지
              않습니다.
            </p>
            <label>
              예약할 승인본
              <select
                aria-label="예약할 승인본"
                value={cReview}
                onChange={e => setCReview(e.target.value)}
              >
                <option value="">승인된 검토 선택</option>
                {approvals.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.brand} · {r.title} · v{r.version}
                  </option>
                ))}
              </select>
            </label>
            <label>
              예약 채널 이름
              <input
                aria-label="예약 채널 이름"
                maxLength={100}
                value={cAccount}
                onChange={e => setCAccount(e.target.value)}
                placeholder="예: 책방 Instagram"
              />
            </label>
            <label>
              예약 일시 (한국 시간)
              <input
                aria-label="예약 일시 (한국 시간)"
                type="datetime-local"
                value={cTime}
                onChange={e => setCTime(e.target.value)}
              />
            </label>
            <label>
              예약 메모 (선택)
              <input
                aria-label="예약 메모 (선택)"
                maxLength={500}
                value={cNote}
                onChange={e => setCNote(e.target.value)}
              />
            </label>
            <label>
              <input type="checkbox" checked={cJob} onChange={e => setCJob(e.target.checked)} />{' '}
              예약 시각부터 모의 큐 자동 진행도 예약
            </label>
            <button
              disabled={busy || !cReview || !cAccount.trim() || !cTime}
              className={s.primary}
              onClick={() =>
                void run(async () => {
                  const r = await api({
                    action: 'compose',
                    reviewId: cReview,
                    accountLabel: cAccount,
                    localDateTime: cTime,
                    note: cNote,
                    scheduleJob: cJob,
                  });
                  await refresh();
                  setSchedulerKey(k => k + 1);
                  setNotice(
                    r.duplicate
                      ? '같은 예약이 이미 있어 기존 예약을 그대로 두었습니다.'
                      : '새 예약을 저장했습니다. 게시 준비와 달력 항목을 만들었고 외부 전송은 하지 않았습니다.'
                  );
                })
              }
            >
              새 예약 저장
            </button>
          </section>
        )}
        <section className={s.panel}>
          <h2>저장한 게시 준비</h2>
          {jobs.map(j => (
            <article className={s.row} key={j.id}>
              <h3>
                {j.brand} · v{j.version}
              </h3>
              <p>
                {label[j.effectiveStatus]} · 현재 원본 v{j.currentVersion}
              </p>
              <p>
                {j.accountLabel} ·{' '}
                {j.scheduledAt ? new Date(j.scheduledAt).toLocaleString('ko-KR') : '시각 미정'}
              </p>
              <p style={{ whiteSpace: 'pre-wrap' }}>{j.caption}</p>
              {!focused && j.effectiveStatus === 'awaiting_connection' && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await simulation({ action: 'enqueue', id: j.id });
                      await refresh();
                      setNotice('외부 전송 없는 모의 큐에 등록했습니다.');
                    })
                  }
                >
                  모의 큐 등록
                </button>
              )}
              {j.status === 'awaiting_connection' && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api({ action: 'cancel', id: j.id });
                      await refresh();
                      setNotice('게시 준비를 취소했습니다. 외부 전송은 없습니다.');
                    })
                  }
                >
                  게시 준비 취소
                </button>
              )}
            </article>
          ))}
          {!jobs.length && <p>준비한 게시 작업이 없습니다.</p>}
        </section>
      </div>
      {!focused && (
        <section className={s.panel}>
          <h2>게시 흐름 모의 실행</h2>
          <p>
            네트워크 호출 없이 접수와 결과 대조를 시험합니다. 실제 자동 게시 기능이 아닙니다. 단계
            실행 버튼으로 진행하며, 접수 후 결과 조회는 10초 간격입니다.
          </p>
          {simulations.map(j => (
            <article className={s.row} key={j.id}>
              <p>
                {simLabel[j.state]} · 모의 전송 시도 {j.attempts}회
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await simulation({ action: 'tick', id: j.id });
                    await refresh();
                  })
                }
              >
                모의 단계 실행
              </button>
              {j.state === 'published' && (
                <div>
                  <label>
                    다시 게시 일시 (한국 시간)
                    <input
                      aria-label="다시 게시 일시 (한국 시간)"
                      type="datetime-local"
                      value={rtimes[j.id] ?? ''}
                      onChange={e => setRtimes({ ...rtimes, [j.id]: e.target.value })}
                    />
                  </label>
                  <button
                    disabled={busy || !rtimes[j.id]}
                    onClick={() =>
                      void run(async () => {
                        await api({
                          action: 'republish',
                          fromQueueId: j.id,
                          localDateTime: rtimes[j.id],
                          scheduleJob: true,
                        });
                        await refresh();
                        setSchedulerKey(k => k + 1);
                        setNotice(
                          '새 게시 준비를 만들어 다시 게시를 예약했습니다. 원본 기록은 그대로 남습니다.'
                        );
                      })
                    }
                  >
                    다시 게시 예약
                  </button>
                </div>
              )}
              {['queued', 'submitted', 'scheduled'].includes(j.state) && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await schedulerApi({
                        action: 'schedule',
                        kind: 'publication_tick',
                        refId: j.id,
                      });
                      await refresh();
                      setSchedulerKey(k => k + 1);
                      setNotice(
                        '모의 게시 자동 진행을 예약했습니다. 희망 게시 시각이 미래이면 그 시각부터, 아니면 바로 10초 간격으로 진행합니다. 실제 게시는 아닙니다.'
                      );
                    })
                  }
                >
                  자동 진행 예약
                </button>
              )}
              {j.state === 'queued' && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await simulation({ action: 'cancel', id: j.id });
                      await refresh();
                    })
                  }
                >
                  모의 작업 취소
                </button>
              )}
            </article>
          ))}
        </section>
      )}
      {history.length > 0 && (
        <section className={s.panel}>
          <h2>다시 게시 기록</h2>
          {history.map(h => (
            <p key={h.id}>
              이전 {fmt(h.fromScheduledAt)} → 새 {fmt(h.toScheduledAt)} (
              {h.toStatus ? (label[h.toStatus] ?? h.toStatus) : '삭제됨'})
            </p>
          ))}
        </section>
      )}
      {!focused && (
        <ScheduledJobs
          key={schedulerKey}
          kind="publication_tick"
          names={Object.fromEntries(simulations.map(j => [j.id, `모의 게시 ${simLabel[j.state]}`]))}
          onChange={refresh}
        />
      )}
    </div>
  );
}
