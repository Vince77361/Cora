'use client';
import { useEffect, useRef, useState } from 'react';

export function ExecutionStop({
  actorId,
  clientId,
  runId,
  onStopped,
  kind,
}: {
  actorId: string;
  clientId: string;
  runId: string;
  onStopped: () => void;
  kind?: 'chat' | 'brand_profile' | 'brand_memory';
}) {
  const identity = actorId + ':' + clientId + ':' + runId + ':' + (kind ?? 'preparation'),
    live = useRef(identity),
    seq = useRef(0);
  live.current = identity;
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setOpen(false);
    setBusy(false);
    setError('');
    return () => {
      seq.current++;
    };
  }, [identity]);
  async function stop() {
    const key = identity,
      n = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/executions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actorId,
            clientId,
            id: runId,
            action: 'stop',
            confirm: true,
            ...(kind ? { kind } : {}),
          }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '중지 상태를 확인하지 못했습니다.');
      if (live.current === key && seq.current === n) {
        setOpen(false);
        onStopped();
      }
    } catch (e) {
      if (live.current === key && seq.current === n)
        setError(e instanceof Error ? e.message : '중지 상태를 확인하지 못했습니다.');
    } finally {
      if (live.current === key && seq.current === n) setBusy(false);
    }
  }
  return (
    <div className="mt-3">
      {!open ? (
        <button onClick={() => setOpen(true)}>결과 반영 중지 검토</button>
      ) : (
        <section aria-label="결과 반영 중지 확인" className="rounded-lg border p-3">
          <h4>이 요청의 결과 반영을 중지할까요?</h4>
          <p>
            {kind
              ? '늦게 도착한 대화·브랜드 제안은 저장·반영하지 않습니다. 기존 대화와 저장 결과는 유지합니다.'
              : '늦게 도착한 응답을 콘텐츠·기획·브랜드 기억에 적용하지 않고 이 브랜드의 자동 제작을 일시중지합니다. 기존 저장 결과는 유지합니다.'}
          </p>
          <p>
            공급사 처리는 계속될 수 있습니다. 처리 취소·환불을 보장하지 않으며 호출 예약을
            돌려주거나 같은 요청을 재시도하지 않습니다.
          </p>
          <button disabled={busy} onClick={() => void stop()}>
            확인하고 결과 반영 중지
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setOpen(false);
              setError('');
            }}
          >
            계속 기다리기
          </button>
          {busy && <p role="status">중지 상태 기록 중…</p>}
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </div>
  );
}
