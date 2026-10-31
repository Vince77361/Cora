'use client';
// D57 판 이동: 편집기 머리의 '‹ v2 / 3 ›'로 저장된 판을 오가고, '이전 판과 비교'로 바로 앞 판과 글을 나란히 본다.
// 판을 열면 저장하지 않은 초안으로 들어오고(현재 저장본은 그대로), 저장하면 새 판이 된다.
import React, { useEffect, useState } from 'react';
import type { Draft } from '@/features/card-editor/utils/model';
import { toErrorMessage } from '@/lib/http/errors';

export interface CompareRow {
  index: number;
  prev: { headline: string; body: string } | null;
  cur: { headline: string; body: string } | null;
  changed: boolean;
}
/** 두 판의 카드 글을 같은 순서로 나란히 맞춘다(장수가 다르면 빈 칸). 캡션은 마지막 줄. */
export function compareDrafts(
  prev: Pick<Draft, 'slides' | 'caption'>,
  cur: Pick<Draft, 'slides' | 'caption'>
): CompareRow[] {
  const n = Math.max(prev.slides.length, cur.slides.length),
    rows: CompareRow[] = [];
  for (let i = 0; i < n; i++) {
    const a = prev.slides[i],
      b = cur.slides[i];
    const p = a ? { headline: a.headline, body: a.body } : null,
      c = b ? { headline: b.headline, body: b.body } : null;
    rows.push({ index: i, prev: p, cur: c, changed: JSON.stringify(p) !== JSON.stringify(c) });
  }
  rows.push({
    index: -1,
    prev: { headline: '캡션', body: prev.caption },
    cur: { headline: '캡션', body: cur.caption },
    changed: prev.caption !== cur.caption,
  });
  return rows;
}

async function call<T>(url: string, data?: unknown): Promise<T> {
  const r = await fetch(
    url,
    data === undefined
      ? { credentials: 'same-origin', cache: 'no-store' }
      : {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
  );
  const v = await r.json();
  if (!r.ok) throw new Error(toErrorMessage(v, '판을 불러오지 못했습니다.'));
  return v as T;
}

export function VersionNav({
  projectId,
  currentVersion,
  viewing,
  draft,
  disabled,
  onOpen,
}: {
  projectId: string;
  currentVersion: number;
  viewing: number | null;
  draft: Draft;
  disabled?: boolean;
  onOpen: (draft: Draft, version: number) => void;
}) {
  const [total, setTotal] = useState(currentVersion),
    [compare, setCompare] = useState<{ version: number; draft: Draft } | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const shown = viewing ?? currentVersion;
  useEffect(() => {
    let live = true;
    call<{ revisions: { version: number }[] }>(
      `/api/cora/revisions?projectId=${encodeURIComponent(projectId)}`
    )
      .then(v => {
        if (live) setTotal(Math.max(currentVersion, ...v.revisions.map(r => r.version)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [projectId, currentVersion]);
  const load = (version: number) =>
    call<{ draft: Draft }>('/api/cora/revisions', {
      action: 'restore',
      projectId,
      version,
      currentVersion,
    }).then(v => v.draft);
  async function go(version: number) {
    setBusy(true);
    setError('');
    try {
      onOpen(await load(version), version);
      setCompare(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function toggleCompare() {
    if (compare) {
      setCompare(null);
      return;
    }
    const v = shown - 1;
    if (v < 1) return;
    setBusy(true);
    setError('');
    try {
      setCompare({ version: v, draft: await load(v) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="version-nav" aria-label="판 이동">
      <div className="version-nav-bar">
        <button
          type="button"
          aria-label="이전 판"
          disabled={disabled || busy || shown <= 1}
          onClick={() => void go(shown - 1)}
        >
          ‹
        </button>
        <span aria-live="polite">
          v{shown} / {total}
          {viewing !== null && viewing !== currentVersion ? ' 보는 중' : ''}
        </span>
        <button
          type="button"
          aria-label="다음 판"
          disabled={disabled || busy || shown >= total}
          onClick={() => void go(shown + 1)}
        >
          ›
        </button>
        <button
          type="button"
          aria-pressed={!!compare}
          disabled={disabled || busy || shown <= 1}
          onClick={() => void toggleCompare()}
        >
          이전 판과 비교
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {compare && (
        <div className="version-compare" aria-label={`v${compare.version}과 지금 비교`}>
          <div className="version-compare-head">
            <b>v{compare.version}</b>
            <b>지금 화면</b>
          </div>
          {compareDrafts(compare.draft, draft).map(r => (
            <div
              key={r.index}
              className="version-compare-row"
              data-changed={r.changed || undefined}
            >
              <div>
                {r.prev ? (
                  <>
                    <small>{r.index < 0 ? '캡션' : `${r.index + 1}장`}</small>
                    <strong>{r.index < 0 ? '' : r.prev.headline}</strong>
                    <p>{r.prev.body}</p>
                  </>
                ) : (
                  <small>없음</small>
                )}
              </div>
              <div>
                {r.cur ? (
                  <>
                    <small>
                      {r.index < 0 ? '캡션' : `${r.index + 1}장`}
                      {r.changed ? ' · 바뀜' : ''}
                    </small>
                    <strong>{r.index < 0 ? '' : r.cur.headline}</strong>
                    <p>{r.cur.body}</p>
                  </>
                ) : (
                  <small>없음</small>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
