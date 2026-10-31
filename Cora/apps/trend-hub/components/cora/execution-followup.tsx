'use client';
import { useEffect, useRef, useState } from 'react';
import type { executionFollowup } from '@/lib/cora/execution-followup';
type Preview = ReturnType<typeof executionFollowup>;
export function ExecutionFollowup({
  actorId,
  clientId,
  runId,
}: {
  actorId: string;
  clientId: string;
  runId: string;
}) {
  const identity = actorId + ':' + clientId + ':' + runId,
    live = useRef(identity),
    seq = useRef(0);
  live.current = identity;
  const [preview, setPreview] = useState<{ key: string; value: Preview } | null>(null),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [receipt, setReceipt] = useState<{ id: string; state: string; reused: boolean } | null>(null);
  useEffect(() => {
    setPreview(null);
    setConfirmed(false);
    setError('');
    setReceipt(null);
    setBusy(false);
    return () => {
      seq.current++;
    };
  }, [identity]);
  async function read() {
    const key = identity,
      n = ++seq.current;
    setBusy(true);
    setConfirmed(false);
    setError('');
    setPreview(null);
    try {
      const r = await fetch(
          '/api/cora/executions?' +
            new URLSearchParams({ actorId, clientId, id: runId, view: 'followup' }),
          { cache: 'no-store' }
        ),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '새 요청 조건을 확인하지 못했습니다.');
      if (live.current === key && seq.current === n) setPreview({ key, value: v });
    } catch (e) {
      if (live.current === key && seq.current === n)
        setError(e instanceof Error ? e.message : '조건 확인 실패');
    } finally {
      if (live.current === key && seq.current === n) setBusy(false);
    }
  }
  const value = preview?.key === identity ? preview.value : null;
  async function start() {
    if (!confirmed || !value?.canStart || busy || receipt) return;
    const key = identity,
      n = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/executions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'followup',
            actorId,
            clientId,
            id: runId,
            context: value.context,
            campaign: { id: value.campaign.id, version: value.campaign.version },
            confirm: true,
          }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '별도 요청이 완료되지 않았습니다.');
      if (live.current === key && seq.current === n) {
        setReceipt(v);
        setConfirmed(false);
      }
    } catch (e) {
      if (live.current === key && seq.current === n) {
        setError(e instanceof Error ? e.message : '요청 실패');
        setConfirmed(false);
        setPreview(null);
      }
    } finally {
      if (live.current === key && seq.current === n) setBusy(false);
    }
  }
  return (
    <section aria-label="실패 후 새 묶음 준비" className="my-4 rounded-lg border p-3">
      <h3>실패 후 새 묶음 준비</h3>
      <p>
        이전 실패를 되돌리거나 자동 재시도하지 않습니다. 현재 선택한 기획과 사실 자료를 확인한 뒤
        별도 요청을 결정하세요.
      </p>
      <button disabled={busy} onClick={() => void read()}>
        새 묶음 요청 조건 확인
      </button>
      {busy && (
        <p role="status">
          현재 요청 확인 중… 페이지를 닫거나 다시 눌러도 이미 시작한 공급사 처리가 취소되는 것은
          아닙니다.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {value && (
        <>
          <p>{value.notice}</p>
          <p>
            현재 기획 v{value.campaign.version} · {value.campaign.title}
          </p>
          <p>
            브랜드 v{value.brandVersion} · 제작 설정 v{value.profileVersion} · 브리프 v
            {value.briefVersion}
          </p>
          <p>
            제작할 콘텐츠 {value.count}개 · 각각 카드 {value.slideCount}장
          </p>
          <ul>
            {value.sources.map(s => (
              <li key={s.id}>{s.title}</li>
            ))}
          </ul>
          <p>
            호출 예약: 브랜드 {value.quotas.client.used}/{value.quotas.client.limit} · 계정 전체{' '}
            {value.quotas.account.used}/{value.quotas.account.limit}
          </p>
          {value.blockers.length > 0 && (
            <ul>
              {value.blockers.map(b => (
                <li key={b.code}>{b.message}</li>
              ))}
            </ul>
          )}
          {value.previous && (
            <p>
              이 실패 기록에서 만든 별도 요청이 이미 있습니다: {value.previous.id} ·{' '}
              {value.previous.state}. 다시 호출하지 않습니다. 실행 목록과 기존 결과를 확인하세요.
            </p>
          )}
          {value.canStart && !receipt && (
            <>
              <label className="my-3 block">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={e => setConfirmed(e.target.checked)}
                />
                현재 기획·자료·제작량을 확인했고, 이전 요청과 별개로 추가 호출 비용이 발생할 수
                있음에 동의합니다.
              </label>
              <button disabled={busy || !confirmed} onClick={() => void start()}>
                이 조건으로 새 묶음 제작
              </button>
            </>
          )}
        </>
      )}
      {receipt && (
        <p role="status">
          {receipt.reused
            ? '이미 접수한 별도 요청을 확인했습니다. 추가 호출하지 않았습니다.'
            : '별도 제작 요청을 처리했습니다.'}{' '}
          실행 {receipt.id} · 상태 {receipt.state}. 실행 기록을 새로고침하고 결과함에서 저장 결과를
          확인하세요.
        </p>
      )}
      <a href={'/prepare?' + new URLSearchParams({ clientId })}>현재 결과함 확인 →</a>
    </section>
  );
}
