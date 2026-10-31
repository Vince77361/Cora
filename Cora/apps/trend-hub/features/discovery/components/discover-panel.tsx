'use client';
// 참고 콘텐츠 찾기 화면: ① 브랜드 핵심 해시태그 → ② 잘 된 릴스(평소의 N배)·자주 터지는 계정 → ③ 광고 라이브러리 링크.
// 직접 아는 계정(경쟁·참고 계정)을 적어 바로 분석할 수도 있다.
import React, { useEffect, useState } from 'react';
import {
  MAX_TAGS,
  MAX_ACCOUNTS,
  HIT_MULTIPLE,
  adLibraryLinks,
  normalizeTag,
  type ScoredAccount,
  type ScoredReel,
  type TagPost,
} from '../utils/model';

type Result = {
  createdAt: string;
  mode: 'tags' | 'accounts';
  source: 'tikhub' | 'meta';
  tags: { tag: string; posts: number }[];
  reels: ScoredReel[];
  accounts: ScoredAccount[];
  tagTop: TagPost[];
  skipped: { username: string; reason: string }[];
  calls: number;
  cached: number;
};
type State = {
  owner: boolean;
  tags: string[];
  source: 'tikhub' | 'meta' | null;
  sourceNote: string;
  used: number;
  limit: number;
  result: Result | null;
};

/** 34,000 → '3.4만', 1,200 → '1,200'. */
export const count = (n: number | null) =>
  n === null
    ? '—'
    : n >= 10000
      ? `${(Math.round(n / 1000) / 10).toLocaleString('ko-KR')}만`
      : n.toLocaleString('ko-KR');

export function DiscoverPanel({ clientId, brandName }: { clientId: string; brandName: string }) {
  const [state, setState] = useState<State | null>(null),
    [tags, setTags] = useState<string[]>([]),
    [draft, setDraft] = useState(''),
    [accounts, setAccounts] = useState('');
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setState(null);
    setError('');
    fetch('/api/cora/discover?' + new URLSearchParams({ clientId }), { cache: 'no-store' })
      .then(r => r.json())
      .then(v => {
        if (!live) return;
        if (v.error) setError(v.error);
        else {
          setState(v);
          setTags(v.tags);
        }
      })
      .catch(() => {
        if (live) setError('불러오지 못했어요.');
      });
    return () => {
      live = false;
    };
  }, [clientId]);
  async function post(label: string, payload: Record<string, unknown>) {
    setBusy(label);
    setError('');
    try {
      const r = await fetch('/api/cora/discover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId, ...payload }),
        }),
        v = await r.json();
      if (!r.ok || v.error) throw new Error(v.error || '요청을 처리하지 못했어요.');
      setState(v);
      setTags(v.tags);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  function addTag() {
    try {
      const t = normalizeTag(draft);
      if (!tags.includes(t) && tags.length < MAX_TAGS) setTags([...tags, t]);
      setDraft('');
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const dirty = state && tags.join(',') !== state.tags.join(','),
    left = state ? Math.max(0, state.limit - state.used) : 0,
    r = state?.result;
  const off = !state?.source,
    disabled = !!busy || !state?.owner;
  const names = accounts
    .split(/[\s,]+/)
    .map(x => x.trim())
    .filter(Boolean);

  return (
    <section aria-label="참고 콘텐츠 찾기">
      <h2>참고 콘텐츠 찾기</h2>
      <p className="muted">
        {brandName || '이 브랜드'}와 같은 주제에서 <b>그 계정 평소보다 몇 배 잘 된 릴스</b>와{' '}
        <b>자주 터지는 계정</b>을 찾아요. 조회 수가 큰 순이 아니라 각 계정의 평소 조회 수(직전 90일
        중앙값)와 비교해서, 작은 계정의 잘 된 릴스도 찾을 수 있어요.
      </p>
      {!state ? (
        <p className="muted">{error || '불러오는 중…'}</p>
      ) : (
        <>
          <p className={off ? 'notice' : 'muted'} role="note">
            {state.sourceNote}
            {!off && ` · 오늘 ${left}회 남음(같은 요청은 하루 동안 다시 가져오지 않아요)`}
          </p>

          <h3>
            ① 브랜드 핵심 해시태그 <small className="muted">최대 {MAX_TAGS}개</small>
          </h3>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {tags.length === 0 && (
              <span className="muted">
                아직 없어요. 손님이 검색할 만한 말을 넣어 주세요(예: 카페창업, 성수카페).
              </span>
            )}
            {tags.map(t => (
              <span
                key={t}
                className="tag"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  width: 'auto',
                  whiteSpace: 'nowrap',
                }}
              >
                #{t}
                {state.owner && (
                  <button
                    type="button"
                    aria-label={`#${t} 빼기`}
                    disabled={disabled}
                    onClick={() => setTags(tags.filter(x => x !== t))}
                    style={{
                      marginLeft: 4,
                      border: 0,
                      background: 'none',
                      padding: '0 2px',
                      minHeight: 0,
                      width: 'auto',
                    }}
                  >
                    ✕
                  </button>
                )}
              </span>
            ))}
          </div>
          {state.owner && (
            <div className="row">
              <input
                aria-label="해시태그 추가"
                value={draft}
                maxLength={40}
                placeholder="#성수카페"
                disabled={disabled || tags.length >= MAX_TAGS}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTag();
                  }
                }}
              />
              <button
                type="button"
                disabled={disabled || !draft.trim() || tags.length >= MAX_TAGS}
                onClick={addTag}
              >
                추가
              </button>
              <button
                type="button"
                disabled={disabled || !dirty}
                onClick={() => void post('save', { action: 'save-tags', tags })}
              >
                {busy === 'save' ? '저장 중…' : '해시태그 저장'}
              </button>
            </div>
          )}
          {state.owner && (
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={disabled || off || !tags.length || !!dirty}
                onClick={() => void post('tags', { action: 'collect', mode: 'tags' })}
              >
                {busy === 'tags'
                  ? '찾는 중… (1~2분)'
                  : `해시태그로 잘 된 릴스 찾기 · 수집 최대 ${tags.length + 16}회`}
              </button>
              {dirty && <span className="muted">해시태그를 먼저 저장해 주세요.</span>}
            </div>
          )}

          <details>
            <summary>알고 있는 계정을 바로 분석하기 (경쟁·참고 계정)</summary>
            <label>
              인스타 계정 이름(최대 {MAX_ACCOUNTS}개, 띄어쓰기나 쉼표로 나눔)
              <textarea
                rows={2}
                value={accounts}
                disabled={disabled}
                placeholder="@cafe_haru @seongsu.coffee"
                onChange={e => setAccounts(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={disabled || off || !names.length}
              onClick={() =>
                void post('accounts', { action: 'collect', mode: 'accounts', usernames: names })
              }
            >
              {busy === 'accounts'
                ? '분석 중…'
                : `이 계정들 분석하기 · 수집 최대 ${Math.min(names.length, MAX_ACCOUNTS) * 2}회`}
            </button>
          </details>
          {!state.owner && (
            <p className="muted" role="note">
              공유받은 브랜드예요. 해시태그와 찾기는 소유자만 할 수 있고, 마지막 결과는 볼 수
              있어요.
            </p>
          )}
          {error && (
            <p role="alert" className="notice">
              {error}
            </p>
          )}

          {r && (
            <>
              <h3>② 평소의 몇 배 잘 된 릴스</h3>
              <p className="muted">
                {new Date(r.createdAt).toLocaleString('ko-KR')} ·{' '}
                {r.mode === 'tags'
                  ? `해시태그 ${r.tags.map(t => '#' + t.tag).join(' ')}에서 찾은 계정 ${r.accounts.length}개`
                  : `계정 ${r.accounts.length}개`}{' '}
                · 새로 수집 {r.calls}회, 저장한 결과 {r.cached}회 ·{' '}
                {r.source === 'tikhub' ? 'TikHub 수집' : 'Meta 공식'}
              </p>
              {!r.reels.length ? (
                <p className="muted">
                  비교할 수 있는 릴스가 없었어요. 해시태그를 더 넓은 말로 바꿔 보세요.
                </p>
              ) : (
                <ul
                  className="discover-reels"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))',
                    gap: 12,
                    listStyle: 'none',
                    padding: 0,
                  }}
                >
                  {r.reels.slice(0, 16).map(x => (
                    <li
                      key={x.url}
                      style={{
                        border: '1px solid var(--border,#e2e6df)',
                        borderRadius: 10,
                        overflow: 'hidden',
                      }}
                    >
                      {x.thumbnail && (
                        <a href={x.url} target="_blank" rel="noreferrer">
                          <img
                            src={x.thumbnail}
                            alt=""
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            style={{
                              width: '100%',
                              aspectRatio: '9/16',
                              objectFit: 'cover',
                              display: 'block',
                            }}
                          />
                        </a>
                      )}
                      <div style={{ padding: 8, display: 'grid', gap: 4 }}>
                        <b className={x.multiple >= HIT_MULTIPLE ? undefined : 'muted'}>
                          평소의 {x.multiple}배
                        </b>
                        <small>
                          조회 {count(x.views)} · 평소 {count(Math.round(x.baseline))}
                        </small>
                        <small>
                          @{x.username} · {new Date(x.publishedAt).toLocaleDateString('ko-KR')}
                        </small>
                        {x.caption && (
                          <small
                            className="muted"
                            style={{
                              overflow: 'hidden',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                            }}
                          >
                            {x.caption}
                          </small>
                        )}
                        <a href={x.url} target="_blank" rel="noreferrer">
                          인스타에서 보기 ↗
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <h3>자주 터지는 계정</h3>
              {!r.accounts.length ? (
                <p className="muted">분석한 계정이 없어요.</p>
              ) : (
                <div className="table-wrap">
                  <table
                    className="discover-accounts"
                    style={{
                      borderCollapse: 'separate',
                      borderSpacing: '14px 6px',
                      textAlign: 'left',
                    }}
                  >
                    <thead>
                      <tr>
                        <th>계정</th>
                        <th>팔로워</th>
                        <th>평소 조회</th>
                        <th>{HIT_MULTIPLE}배 넘은 릴스</th>
                        <th>가장 잘 된 릴스</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.accounts.map(a => (
                        <tr key={a.username}>
                          <td>
                            <a
                              href={`https://www.instagram.com/${a.username}/`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              @{a.username}
                            </a>
                            {a.name && <small className="muted"> {a.name}</small>}
                          </td>
                          <td>{count(a.followers)}</td>
                          <td>{count(a.usual)}</td>
                          <td>
                            {a.hits}/{a.scored}개
                            {a.hitRate !== null && ` (${Math.round(a.hitRate * 100)}%)`}
                          </td>
                          <td>
                            {a.best ? (
                              <a href={a.best.url} target="_blank" rel="noreferrer">
                                평소의 {a.best.multiple}배 ↗
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {r.skipped.length > 0 && (
                <details>
                  <summary>분석하지 못한 계정 {r.skipped.length}개</summary>
                  <ul>
                    {r.skipped.map(x => (
                      <li key={x.username}>
                        @{x.username}: {x.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {r.tagTop.length > 0 && (
                <details>
                  <summary>해시태그 인기 릴스(조회 수 순, 평소와 비교 전)</summary>
                  <ul>
                    {r.tagTop.slice(0, 12).map(p => (
                      <li key={p.id}>
                        <a href={p.url} target="_blank" rel="noreferrer">
                          {p.username ? `@${p.username}` : '게시물'} · 조회 {count(p.views)} · #
                          {p.tag}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <p className="muted">
                <small>
                  배수 = 이 릴스 조회 수 ÷ 같은 계정이 직전 90일 동안 올린 릴스 조회 수의 중앙값.
                  올린 지 48시간 안 된 릴스와 비교할 릴스가 5개 미만인 경우는 빼요. 조회 수는 가져온
                  시점 누적값이에요.
                </small>
              </p>
            </>
          )}

          <h3>③ 광고 라이브러리에서 더 보기</h3>
          <p className="muted">
            Meta 광고 라이브러리(무료 공개)에서 지금 돌아가는 광고와 유료 파트너십 게시물을 볼 수
            있어요.
          </p>
          {!(state.tags.length || brandName) ? (
            <p className="muted">해시태그를 저장하면 링크가 생겨요.</p>
          ) : (
            <ul>
              {(state.tags.length ? state.tags : [brandName]).slice(0, 5).flatMap(t =>
                adLibraryLinks(t)
                  .slice(0, 1)
                  .map(l => (
                    <li key={t}>
                      <a href={l.url} target="_blank" rel="noreferrer">
                        {l.label} ↗
                      </a>{' '}
                      <small className="muted">{l.how}</small>
                    </li>
                  ))
              )}
              {(() => {
                const l = adLibraryLinks(state.tags[0] ?? brandName)[1];
                return (
                  <li>
                    <a href={l.url} target="_blank" rel="noreferrer">
                      {l.label} ↗
                    </a>{' '}
                    <small className="muted">{l.how}</small>
                  </li>
                );
              })()}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
