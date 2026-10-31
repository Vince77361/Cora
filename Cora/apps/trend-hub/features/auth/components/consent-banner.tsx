'use client';
// 작업 17: 로그인한 사용자가 현재 판의 이용약관·개인정보처리방침에 동의하지 않았으면 위에 띄운다.
import React, { useEffect, useState } from 'react';
import type { ConsentStatus } from '@/features/auth/services/consent';
import { toErrorMessage } from '@/lib/http/errors';

export function ConsentBanner() {
  const [status, setStatus] = useState<ConsentStatus | null>(null),
    [checked, setChecked] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    fetch('/api/cora/consent', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(v => {
        if (live && v) setStatus(v.consent);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!status || status.complete) return null;
  async function agree() {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/consent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agree: true, version: status!.version }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(toErrorMessage(v));
      setStatus(v.consent);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="consent-banner" role="region" aria-label="약관 동의">
      <label>
        <input
          type="checkbox"
          aria-label="이용약관과 개인정보처리방침에 동의"
          checked={checked}
          onChange={e => setChecked(e.target.checked)}
        />{' '}
        [필수]{' '}
        <a href="/terms" target="_blank" rel="noreferrer">
          이용약관
        </a>
        과{' '}
        <a href="/privacy" target="_blank" rel="noreferrer">
          개인정보처리방침
        </a>
        ({status.version})에 동의합니다.
      </label>
      <button
        type="button"
        className="primary"
        disabled={!checked || busy}
        onClick={() => void agree()}
      >
        동의하기
      </button>
      {!checked && <span className="muted">체크한 뒤 동의할 수 있어요.</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
