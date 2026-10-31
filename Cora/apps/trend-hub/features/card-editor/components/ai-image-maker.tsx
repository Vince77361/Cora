'use client';
// AI로 사진 만들기(카드·영상 장면 공용): 한 줄 설명 → 사진 1장 → 미리 보고 '이 사진 쓰기'. 무료 시험 사진인지·비용이 드는지 먼저 보여 준다.
// 유료일 때는 비용 동의 체크 없이는 만들지 않는다. 글자가 보이는 사진은 경고한다.
import React, { useEffect, useState } from 'react';
import { toErrorMessage } from '@/lib/http/errors';

type State = {
  enabled: boolean;
  simulation: boolean;
  model: string;
  unitCapKRW: number | null;
  reason: string;
  used: number;
  limit: number;
};
type Result = {
  image: string;
  provider: string;
  model: string;
  simulation: boolean;
  textCheck: { status: string };
  used: number;
  limit: number;
};

export function AiImageMaker({
  target,
  clientId,
  ratio,
  headline,
  body,
  disabled,
  onUse,
}: {
  target: 'card' | 'video';
  clientId?: string | null;
  ratio?: string;
  headline?: string;
  body?: string;
  disabled?: boolean;
  onUse: (dataUri: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [st, setSt] = useState<State | null>(null),
    [desc, setDesc] = useState(''),
    [agree, setAgree] = useState(false);
  const [since, setSince] = useState<number | null>(null),
    [now, setNow] = useState(0),
    [result, setResult] = useState<Result | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    if (!open || st) return;
    fetch('/api/cora/ai-image', { cache: 'no-store' })
      .then(r => r.json())
      .then(v => {
        if (!v.error) setSt(v);
        else setError(toErrorMessage(v));
      })
      .catch(() => setError('AI 사진 설정을 읽지 못했어요.'));
  }, [open, st]);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [since]);
  const client =
    clientId ??
    (typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('clientId')
      : null);
  async function make() {
    setError('');
    setResult(null);
    setSince(Date.now());
    setNow(Date.now());
    try {
      const r = await fetch('/api/cora/ai-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          clientId: client || null,
          description: desc,
          headline,
          body,
          ratio,
          confirm: agree,
        }),
      });
      const v = await r.json();
      if (!r.ok) throw new Error(toErrorMessage(v, '사진을 만들지 못했어요.'));
      setResult(v);
      setSt(x => x && { ...x, used: v.used });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSince(null);
    }
  }
  const paid = st && !st.simulation,
    left = st ? Math.max(0, st.limit - st.used) : 0;
  return (
    <details
      className="ai-image"
      open={open}
      onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>✦ AI로 사진 만들기</summary>
      {!st ? (
        <p className="muted">{error || '설정을 확인하는 중…'}</p>
      ) : !st.enabled ? (
        <p className="muted" role="note">
          지금은 AI 사진을 만들 수 없어요: {st.reason}
        </p>
      ) : (
        <>
          <p className="muted">
            {st.simulation
              ? '무료 시험 사진(외부 호출 없음)으로 만들어요. 운영 서버에서는 실제 AI 사진이 나와요.'
              : `실제 AI 사진(${st.model}) · 장당 최대 ${st.unitCapKRW?.toLocaleString('ko-KR')}원`}{' '}
            · 오늘 {left}장 남음
          </p>
          <label>
            어떤 사진이 필요할까요?
            <textarea
              rows={2}
              maxLength={300}
              value={desc}
              disabled={disabled || !!since}
              onChange={e => setDesc(e.target.value)}
              placeholder={
                headline
                  ? `비우면 '${headline.slice(0, 20)}' 글로 장면을 만들어요`
                  : '예: 창가 햇빛 아래 놓인 라떼 한 잔'
              }
            />
          </label>
          {paid && (
            <label className="ai-image-agree">
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />{' '}
              비용(장당 최대 {st.unitCapKRW?.toLocaleString('ko-KR')}원)이 드는 것에 동의해요
            </label>
          )}
          <button
            type="button"
            className="primary"
            disabled={disabled || !!since || left <= 0 || (!!paid && !agree)}
            onClick={() => void make()}
          >
            {since
              ? `만드는 중 · ${Math.floor((now - since) / 1000)}초`
              : result
                ? '다시 만들기'
                : '사진 만들기'}
          </button>
          {left <= 0 && <p className="muted">오늘 한도를 다 썼어요. 내일 다시 만들 수 있어요.</p>}
        </>
      )}
      {error && st && (
        <p role="alert" className="ai-image-error">
          {error}
        </p>
      )}
      {result && (
        <div className="ai-image-result">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={result.image} alt="AI가 만든 사진 미리보기" />
          {result.textCheck.status === 'text' && (
            <p role="alert" className="ai-image-error">
              사진 안에 글자·숫자가 보여요. 다시 만드는 것을 권해요.
            </p>
          )}
          <p className="muted">
            {result.simulation ? '무료 시험 사진' : 'AI 사진'} · {result.provider}/{result.model} ·
            사용 권리와 사실에 맞는지 확인한 뒤 쓰세요.
          </p>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={disabled}
              onClick={() => {
                onUse(result.image);
                setResult(null);
              }}
            >
              이 사진 쓰기
            </button>
            <button type="button" onClick={() => setResult(null)}>
              취소
            </button>
          </div>
        </div>
      )}
    </details>
  );
}
