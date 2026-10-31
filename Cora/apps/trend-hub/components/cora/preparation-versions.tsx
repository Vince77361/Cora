'use client';
import { useEffect, useRef, useState } from 'react';
import type { Draft } from '@/lib/cora/model';
type Summary = {
  version: number;
  created: string;
  slideCount: number;
  captionPreview: string;
  current: boolean;
};
export function PreparationVersions({
  projectId,
  currentVersion,
  current,
  actorId,
  busy,
  onRestore,
}: {
  projectId: string;
  currentVersion: number;
  current: Draft;
  actorId: string;
  busy: boolean;
  onRestore: (draft: Draft, version: number) => void;
}) {
  const [versions, setVersions] = useState<Summary[]>([]),
    [snapshot, setSnapshot] = useState<{ version: number; draft: Draft } | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const identity = actorId + ':' + projectId + ':' + currentVersion,
    live = useRef(identity),
    sequence = useRef(0);
  live.current = identity;
  useEffect(() => {
    const key = identity;
    let active = true;
    setVersions([]);
    setSnapshot(null);
    setError('');
    setLoading(false);
    ++sequence.current;
    void fetch(
      '/api/cora/revisions?projectId=' +
        encodeURIComponent(projectId) +
        '&actorId=' +
        encodeURIComponent(actorId)
    )
      .then(async r => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error);
        if (active && live.current === key) setVersions(b.revisions);
      })
      .catch(e => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
      ++sequence.current;
    };
  }, [identity]);
  async function compare(version: number) {
    const key = identity,
      n = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/cora/revisions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'restore', actorId, projectId, version, currentVersion }),
        }),
        b = await r.json();
      if (!r.ok) throw new Error(b.error);
      if (live.current === key && sequence.current === n) setSnapshot({ version, draft: b.draft });
    } catch (e) {
      if (live.current === key && sequence.current === n) setError((e as Error).message);
    } finally {
      if (live.current === key && sequence.current === n) setLoading(false);
    }
  }
  return (
    <details className="mt-5 rounded-lg border p-3">
      <summary>수정 이력·이전 버전 비교</summary>
      {error && <p role="alert">{error}</p>}
      <div className="my-3 flex flex-wrap gap-2">
        {versions.map(v => (
          <button
            key={v.version}
            disabled={busy || loading}
            onClick={() => void compare(v.version)}
          >
            버전 {v.version}
            {v.current ? ' · 현재' : ''} 비교
          </button>
        ))}
      </div>
      {snapshot && (
        <>
          <p className="text-sm">
            왼쪽: 버전 {snapshot.version} · 오른쪽: 현재 편집 내용. 비교는 저장본을 변경하지
            않습니다.
          </p>
          {Array.from(
            { length: Math.max(snapshot.draft.slides.length, current.slides.length) },
            (_, i) => (
              <div className="my-3 grid gap-3 sm:grid-cols-2" key={i}>
                {[snapshot.draft, current].map((d, j) => (
                  <div className="rounded-lg border p-3" key={j}>
                    <b>
                      카드 {i + 1} · {j ? '현재' : '이전'}
                    </b>
                    <h3>{d.slides[i]?.headline ?? '카드 없음'}</h3>
                    <p className="whitespace-pre-wrap">{d.slides[i]?.body}</p>
                  </div>
                ))}
              </div>
            )
          )}
          <div className="my-3 grid gap-3 sm:grid-cols-2">
            {[snapshot.draft, current].map((d, j) => (
              <div className="rounded-lg border p-3" key={j}>
                <b>{j ? '현재' : '이전'} 캡션</b>
                <p className="whitespace-pre-wrap">{d.caption}</p>
              </div>
            ))}
          </div>
          <button
            disabled={busy || loading}
            onClick={() => {
              if (
                window.confirm(
                  '이전 내용을 편집 초안으로 불러올까요? 현재 수정은 복구함에 보관한 뒤 진행해 주세요. 저장 시 새로운 버전이 생깁니다.'
                )
              )
                onRestore({ ...snapshot.draft, workStatus: 'draft' }, currentVersion);
            }}
          >
            비교한 버전을 편집 초안으로
          </button>
        </>
      )}
    </details>
  );
}
