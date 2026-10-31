'use client';
import { useEffect, useRef, useState } from 'react';
import type { campaignFollowup } from '@/lib/cora/campaign-followup';
type Preview = ReturnType<typeof campaignFollowup>;
export function CampaignFollowup({
  actorId,
  clientId,
  runId,
}: {
  actorId: string;
  clientId: string;
  runId: string;
}) {
  const identity = actorId + ':' + clientId + ':' + runId,
    seq = useRef(0),
    live = useRef(identity);
  live.current = identity;
  const [preview, setPreview] = useState<Preview | null>(null),
    [options, setOptions] = useState<Preview['availableSources']>([]),
    [count, setCount] = useState(1),
    [sourceIds, setSources] = useState<string[]>([]),
    [configured, setConfigured] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [receipt, setReceipt] = useState<{ id: string; state: string; reused: boolean } | null>(null);
  useEffect(() => {
    setPreview(null);
    setOptions([]);
    setCount(1);
    setSources([]);
    setConfigured(false);
    setConfirmed(false);
    setBusy(false);
    setError('');
    setReceipt(null);
    return () => {
      seq.current++;
    };
  }, [identity]);
  function invalidate() {
    setPreview(null);
    setConfirmed(false);
    setError('');
  }
  async function read() {
    const key = identity,
      n = ++seq.current;
    setBusy(true);
    invalidate();
    try {
      const q = new URLSearchParams({
        actorId,
        clientId,
        id: runId,
        view: 'proposal-followup',
        count: String(count),
      });
      if (configured)
        for (const id of sourceIds.length ? sourceIds : ['']) q.append('sourceId', id);
      const r = await fetch('/api/cora/executions?' + q, { cache: 'no-store' }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '현재 기획 조건 확인 실패');
      if (live.current === key && seq.current === n) {
        setPreview(v);
        setOptions(v.availableSources);
        setSources(v.sourceIds);
        setConfigured(true);
      }
    } catch (e) {
      if (live.current === key && seq.current === n)
        setError(e instanceof Error ? e.message : '조건 확인 실패');
    } finally {
      if (live.current === key && seq.current === n) setBusy(false);
    }
  }
  async function start() {
    if (!preview?.canStart || !confirmed || busy || receipt) return;
    const key = identity,
      n = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/executions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'proposal-followup',
            actorId,
            clientId,
            id: runId,
            context: preview.context,
            briefId: preview.brief.id,
            count: preview.count,
            sourceIds: preview.sourceIds,
            confirm: true,
          }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '별도 기획 요청 실패');
      if (live.current === key && seq.current === n) {
        setReceipt(v);
        setConfirmed(false);
      }
    } catch (e) {
      if (live.current === key && seq.current === n) {
        setError(e instanceof Error ? e.message : '요청 실패');
        setPreview(null);
        setConfirmed(false);
      }
    } finally {
      if (live.current === key && seq.current === n) setBusy(false);
    }
  }
  return (
    <section aria-label="실패 후 새 기획 준비" className="my-4 rounded-lg border p-3">
      <h3>실패 후 새 기획 준비</h3>
      <p>
        현재 확정 방향의 자료와 후보 수를 다시 정해 별도 요청을 준비합니다. 이전 기획·판단·승인을
        자동으로 복사하지 않습니다.
      </p>
      <label>
        기획 후보 수
        <select
          aria-label="별도 기획 후보 수"
          value={count}
          disabled={busy || !!receipt}
          onChange={e => {
            setCount(Number(e.target.value));
            invalidate();
          }}
        >
          {[1, 2, 3].map(n => (
            <option key={n} value={n}>
              {n}개
            </option>
          ))}
        </select>
      </label>
      {options.length > 0 && (
        <fieldset disabled={busy || !!receipt}>
          <legend>현재 확정 자료 중 사용할 출처 (1–5개)</legend>
          {options.map(s => (
            <label className="row" key={s.id}>
              <input
                style={{ width: 'auto' }}
                type="checkbox"
                checked={sourceIds.includes(s.id)}
                onChange={e => {
                  setSources(old =>
                    e.target.checked ? [...old, s.id] : old.filter(id => id !== s.id)
                  );
                  invalidate();
                }}
              />
              {s.title}
            </label>
          ))}
        </fieldset>
      )}
      <button disabled={busy || !!receipt} onClick={() => void read()}>
        새 기획 요청 조건 확인
      </button>
      {busy && (
        <p role="status">
          현재 요청 확인 중… 공급사 처리·과금은 창을 닫는 것으로 취소되지 않습니다.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <p>{preview.notice}</p>
          <p>
            원문 인용 필수:{' '}
            {preview.requireSourceQuotes
              ? '사용 · 이전 요청의 조건을 유지합니다. 누락·변형 인용은 저장하지 않습니다'
              : '미사용 또는 과거 기록 없음'}
            . 모든 주장에 대한 사실 검증은 별도입니다.
          </p>
          <p>
            확정 방향 v{preview.brief.version} · 브랜드 v{preview.brandVersion} · 제작 설정 v
            {preview.profileVersion}
          </p>
          <p>기획 후보 {preview.count}개 · 카드·영상 제작 요청은 보내지 않습니다.</p>
          <ul>
            {preview.sources.map(s => (
              <li key={s.id}>{s.title}</li>
            ))}
          </ul>
          <p>
            호출 예약: 브랜드 {preview.quotas.client.used}/{preview.quotas.client.limit} · 계정 전체{' '}
            {preview.quotas.account.used}/{preview.quotas.account.limit}
          </p>
          {preview.blockers.length > 0 && (
            <ul>
              {preview.blockers.map(b => (
                <li key={b.code}>{b.message}</li>
              ))}
            </ul>
          )}
          {preview.previous && (
            <p>
              이 실패 기록의 별도 요청이 이미 있습니다: {preview.previous.id} ·{' '}
              {preview.previous.state}. 다시 호출하지 않습니다.
            </p>
          )}
          {preview.canStart && !receipt && (
            <>
              <label className="row">
                <input
                  style={{ width: 'auto' }}
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={e => setConfirmed(e.target.checked)}
                />
                현재 자료·후보 수를 확인했고 이전 요청과 별개의 호출 비용에 동의합니다.
              </label>
              <button disabled={busy || !confirmed} onClick={() => void start()}>
                이 조건으로 새 기획 후보 요청
              </button>
            </>
          )}
        </>
      )}
      {receipt && (
        <p role="status">
          {receipt.reused
            ? '기존 별도 요청을 확인했습니다. 추가 호출하지 않았습니다.'
            : '별도 기획 요청을 처리했습니다.'}{' '}
          실행 {receipt.id} · 상태 {receipt.state}. 기획 후보를 검토한 뒤 직접 선택하세요.
        </p>
      )}
      <a href={'/workspace?' + new URLSearchParams({ clientId, tab: 'campaign' })}>
        현재 콘텐츠 기획 열기 →
      </a>
    </section>
  );
}
