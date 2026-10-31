'use client';
// 브랜드 계정 목록: 한 브랜드에 인스타·틱톡·유튜브 등 여러 계정. 공식 연결된 인스타 계정은 표시한다.
import React, { useEffect, useState } from 'react';
import { CHANNEL_PLATFORMS, type BrandChannel, type ChannelPlatform } from '../utils/model';

const LABEL = Object.fromEntries(CHANNEL_PLATFORMS) as Record<ChannelPlatform, string>;
export function BrandChannels({
  clientId,
  brandName,
  blocked,
}: {
  clientId: string;
  brandName: string;
  blocked: boolean;
}) {
  const [list, setList] = useState<BrandChannel[] | null>(null),
    [owner, setOwner] = useState(false),
    [linked, setLinked] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{
    platform: ChannelPlatform;
    handle: string;
    url: string;
    note: string;
  }>({ platform: 'instagram', handle: '', url: '', note: '' });
  useEffect(() => {
    let live = true;
    setList(null);
    fetch('/api/cora/brand-channels?' + new URLSearchParams({ clientId }), { cache: 'no-store' })
      .then(r => r.json())
      .then(v => {
        if (!live) return;
        if (v.error) setError(v.error);
        else {
          setList(v.channels);
          setOwner(v.owner);
        }
      });
    fetch('/api/cora/client-accounts?' + new URLSearchParams({ clientId }), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(v => {
        if (live && v?.binding?.active) setLinked(String(v.binding.username ?? '').toLowerCase());
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [clientId]);
  async function act(payload: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/brand-channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId, ...payload }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error);
      setList(v.channels);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="브랜드 계정">
      <h2>{brandName || '브랜드'}의 계정</h2>
      <p className="muted">
        이 브랜드가 쓰는 SNS 계정을 모두 등록하세요. 인스타그램은 '계정과 진단' 탭에서 공식 연결하면
        숫자를 자동으로 가져와요.
      </p>
      {!list ? (
        <p className="muted">{error || '불러오는 중…'}</p>
      ) : (
        <ul className="brand-channel-list">
          {list.length === 0 && <li className="muted">아직 등록한 계정이 없어요.</li>}
          {list.map(c => (
            <li key={c.id}>
              <span className="tag">{LABEL[c.platform]}</span>
              <b>
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer">
                    @{c.handle}
                  </a>
                ) : (
                  `@${c.handle}`
                )}
              </b>
              {c.platform === 'instagram' && linked === c.handle.toLowerCase() && (
                <span className="tag linked">공식 연결됨</span>
              )}
              {c.note && <small className="muted">{c.note}</small>}
              {owner && (
                <button
                  type="button"
                  disabled={busy || blocked}
                  onClick={() => {
                    if (
                      window.confirm(
                        `@${c.handle} 계정을 목록에서 뺄까요? 공식 연결과 저장한 자료는 그대로예요.`
                      )
                    )
                      void act({ action: 'remove', id: c.id });
                  }}
                >
                  빼기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {owner ? (
        <div className="brand-channel-form">
          <label>
            플랫폼
            <select
              value={form.platform}
              disabled={busy || blocked}
              onChange={e => setForm({ ...form, platform: e.target.value as ChannelPlatform })}
            >
              {CHANNEL_PLATFORMS.map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            계정 이름
            <input
              value={form.handle}
              maxLength={100}
              disabled={busy || blocked}
              placeholder="@lotte_chilsung"
              onChange={e => setForm({ ...form, handle: e.target.value })}
            />
          </label>
          <label>
            링크(선택)
            <input
              value={form.url}
              maxLength={500}
              disabled={busy || blocked}
              placeholder="https://…"
              onChange={e => setForm({ ...form, url: e.target.value })}
            />
          </label>
          <label>
            메모(선택)
            <input
              value={form.note}
              maxLength={200}
              disabled={busy || blocked}
              placeholder="예: 신제품 전용 계정"
              onChange={e => setForm({ ...form, note: e.target.value })}
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || blocked || !form.handle.trim()}
            onClick={() =>
              void act({ action: 'add', ...form }).then(ok => {
                if (ok) setForm({ ...form, handle: '', url: '', note: '' });
              })
            }
          >
            계정 추가
          </button>
        </div>
      ) : (
        list && (
          <p className="muted" role="note">
            공유받은 브랜드예요. 계정 목록은 소유자만 바꿀 수 있어요.
          </p>
        )
      )}
      {error && list && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
    </section>
  );
}
