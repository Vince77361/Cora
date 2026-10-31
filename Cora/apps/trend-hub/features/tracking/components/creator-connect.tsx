'use client';
// 크리에이터 연결 화면(로그인 없음, 유비 10/30): 브랜드가 보낸 링크로 Instagram 읽기 권한을 연결하고, 같은 화면에서 끊는다.
import React, { useEffect, useState } from 'react';
import s from './tracking.module.css';
import { toErrorMessage } from '@/lib/http/errors';

type View = {
  valid: boolean;
  brand: string;
  group: string;
  connected: string | null;
  expiresAt: string | null;
};
const RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: {
    ok: true,
    text: '연결했어요. 이제 브랜드가 이 협업 게시물의 성과를 정확히 볼 수 있어요.',
  },
  denied: { ok: false, text: 'Instagram에서 허용하지 않아 연결하지 않았어요.' },
  failed: {
    ok: false,
    text: '연결하지 못했어요. 잠시 뒤 다시 해 주세요. 계속 안 되면 브랜드에 알려 주세요.',
  },
};

export function CreatorConnect({ invite }: { invite: string }) {
  const [view, setView] = useState<View | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState('');
  useEffect(() => {
    setResult(new URLSearchParams(window.location.search).get('result') ?? '');
    fetch(`/api/cora/creator-connect?invite=${encodeURIComponent(invite)}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(setView)
      .catch(() => setError('불러오지 못했어요.'));
  }, [invite]);
  async function act(action: 'start' | 'disconnect') {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/creator-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invite, action }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(toErrorMessage(d, '요청을 처리하지 못했어요.'));
      if (action === 'start') {
        window.location.href = d.url;
        return;
      }
      setView(d);
      setResult('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const msg = RESULT[result];
  return (
    <div className={s.shell}>
      <main className={s.page} style={{ maxWidth: 640 }}>
        <header className={s.head}>
          <h1>협업 게시물 성과 연결</h1>
          <p className={s.muted}>
            Cora에 가입하지 않아도 돼요. 이 링크는 한 브랜드의 협업 성과 확인에만 쓰여요.
          </p>
        </header>
        {error && (
          <p className={s.notice} role="alert">
            {error}
          </p>
        )}
        {msg && (
          <p className={msg.ok ? s.ok : s.notice} role="status">
            {msg.text}
          </p>
        )}
        {!view ? (
          <p className={s.muted}>불러오는 중…</p>
        ) : !view.valid ? (
          <section className={s.panel}>
            <p>이 링크는 만료됐거나 없는 링크예요. 브랜드에 새 링크를 요청해 주세요.</p>
          </section>
        ) : (
          <>
            <section className={s.panel}>
              <p>
                <b>{view.brand || '브랜드'}</b>가 <b>{view.group}</b> 협업 게시물의 성과를 보려고
                연결을 요청했어요.
              </p>
              <div>
                <p className={s.muted}>연결하면 브랜드가 볼 수 있는 것</p>
                <ul>
                  <li>내 계정 이름과 최근 게시물 목록</li>
                  <li>협업 게시물의 조회·도달·저장·공유·좋아요·댓글 수</li>
                </ul>
                <p className={s.muted}>
                  할 수 없는 것: 게시하기, 댓글 쓰기, 메시지 보기, 비밀번호 보기.
                </p>
              </div>
              {view.connected ? (
                <div className={s.row}>
                  <span className={`${s.badge} ${s.live}`}>@{view.connected} 연결됨</span>
                  <button
                    type="button"
                    className={s.btn}
                    disabled={busy}
                    onClick={() => void act('disconnect')}
                  >
                    연결 끊기
                  </button>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    className={`${s.btn} ${s.primary}`}
                    disabled={busy}
                    onClick={() => void act('start')}
                  >
                    Instagram으로 연결하기
                  </button>
                </div>
              )}
              <p className={s.muted}>
                비즈니스·크리에이터 계정만 연결돼요. 지금은 시험 기간이라 Cora 앱 테스터로 등록된
                계정만 연결될 수 있어요.
              </p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
