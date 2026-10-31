'use client';
// 작업 17: 로그인한 사용자가 현재 판의 이용약관·개인정보처리방침에 동의하지 않았으면 위에 띄운다.
import React, { useState } from 'react';
import { toErrorMessage } from '@/lib/http/errors';
import { useSession } from '@/hooks/use-session';
import { useAgreeMutation, useConsent } from '../hooks/use-consent';

export function ConsentBanner() {
  const userId = useSession().data?.user?.id,
    status = useConsent(userId).data ?? null,
    agreeMutation = useAgreeMutation(userId);
  const [checked, setChecked] = useState(false),
    [error, setError] = useState('');
  const busy = agreeMutation.isPending;
  if (!status || status.complete) return null;
  async function agree() {
    setError('');
    try {
      await agreeMutation.mutateAsync(status!.version);
    } catch (e) {
      setError(toErrorMessage(e));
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
