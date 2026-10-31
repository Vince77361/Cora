'use client';
import { Note } from './note';
import { useEffect, useRef, useState } from 'react';
import type { HomeSummary } from '@/lib/cora/home-summary';
import { studioLink } from '@/lib/cora/workspace-links';
export function HomeContent({
  actorId,
  clientId,
  blocked,
  onIdentityLost,
}: {
  actorId: string;
  clientId: string;
  blocked: boolean;
  onIdentityLost: () => void;
}) {
  const [data, setData] = useState<HomeSummary | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const seq = useRef(0),
    scope = useRef(''),
    shown = useRef(''),
    last = useRef(0);
  scope.current = actorId + ':' + clientId;
  const lost = useRef(onIdentityLost);
  lost.current = onIdentityLost;
  async function read() {
    // 같은 계정·브랜드를 다시 읽을 때는 이전 숫자를 둔 채 새 값으로 바꾼다(화면이 비었다 다시 차며 튀지 않게). 대상이 바뀌면 비운다.
    const n = ++seq.current,
      key = scope.current;
    last.current = Date.now();
    if (shown.current !== key) setData(null);
    setError('');
    setLoading(true);
    try {
      const r = await fetch('/api/cora/home?' + new URLSearchParams({ actorId, clientId }), {
          cache: 'no-store',
        }),
        v = await r.json();
      if (n !== seq.current || key !== scope.current) return;
      if (!r.ok) {
        if (r.status === 401 || r.status === 409) lost.current();
        throw new Error(v.error ?? '저장 현황을 읽지 못했습니다.');
      }
      if (v.clientId !== clientId) throw new Error('조회 브랜드를 확인하지 못했습니다.');
      shown.current = key;
      setData(v);
    } catch (e) {
      if (n === seq.current && key === scope.current)
        setError(e instanceof Error ? e.message : '저장 현황 조회 실패');
    } finally {
      if (n === seq.current && key === scope.current) setLoading(false);
    }
  }
  useEffect(() => {
    void read();
    // focus·visibilitychange 가 함께 오므로 5초 안의 거듭된 다시 읽기는 건너뛴다. 숨겨질 때 비우는 동작은 그대로 둔다.
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - last.current > 5000) void read();
      } else {
        seq.current++;
        shown.current = '';
        setData(null);
        setLoading(false);
      }
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      seq.current++;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [actorId, clientId]);
  const plan = '/workspace?' + new URLSearchParams({ clientId, tab: 'executions' });
  return (
    <section aria-label="이 브랜드의 저장 작업" className="space-y-3">
      <div className="row section-head">
        <h2>이어서 하기</h2>
        <button disabled={loading} onClick={() => void read()}>
          새로고침
        </button>
      </div>
      {loading && !data && <p role="status">저장 작업 확인 중…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !data && !error && (
        <p className="muted">
          화면을 다시 보면 저장 현황을 불러옵니다.{' '}
          <button className="text-link" onClick={() => void read()}>
            지금 불러오기 ›
          </button>
        </p>
      )}
      {data && (
        <>
          <div className="grid tiles">
            <div className="tile">
              <h3>수정·검토할 콘텐츠</h3>
              <p className="tile-number">{data.projects.draft + data.projects.review}</p>
              <p className="tile-sub">
                초안 {data.projects.draft} · 검토 중 {data.projects.review} · 내 검토 완료{' '}
                {data.projects.ready}
                {data.projects.other > 0 ? ' · 기타 ' + data.projects.other : ''}
              </p>
              <a
                aria-disabled={blocked}
                onClick={e => {
                  if (blocked) e.preventDefault();
                }}
                className="cta"
                href={studioLink({ clientId, view: 'library' })}
              >
                저장 콘텐츠 열기
              </a>
            </div>
            <div className="tile">
              <h3>고를 초안 후보</h3>
              <p className="tile-number">{data.candidates.pending}</p>
              <p className="tile-sub">
                선택 {data.candidates.selected} · 보류 {data.candidates.held}
              </p>
              <a
                aria-disabled={blocked}
                onClick={e => {
                  if (blocked) e.preventDefault();
                }}
                className="cta"
                href={'/prepare?' + new URLSearchParams({ clientId })}
              >
                초안 결과함 열기
              </a>
            </div>
            <div className="tile">
              <h3>확인할 실행</h3>
              <p className="tile-number">{data.runs.failed + data.runs.unknown}</p>
              <p className="tile-sub">
                처리 중 {data.runs.running} · 실패 이력 {data.runs.failed} · 결과 확인 중{' '}
                {data.runs.unknown}
              </p>
              <a
                aria-disabled={blocked}
                onClick={e => {
                  if (blocked) e.preventDefault();
                }}
                className="cta"
                href={plan}
              >
                실행 기록 확인
              </a>
            </div>
          </div>
          {data.recent.length > 0 ? (
            <div>
              <h3>최근 저장한 콘텐츠</h3>
              {data.recent.map(p => (
                <p key={p.id}>
                  <a
                    aria-disabled={blocked}
                    onClick={e => {
                      if (blocked) e.preventDefault();
                    }}
                    href={studioLink({ clientId, projectId: p.id })}
                  >
                    {p.title || '제목 없는 콘텐츠'}
                  </a>{' '}
                  · 현재 v{p.version} ·{' '}
                  {(
                    { draft: '초안', review: '검토 중', ready: '내 검토 완료' } as Record<
                      string,
                      string
                    >
                  )[p.status] ?? '상태 확인 필요'}
                </p>
              ))}
            </div>
          ) : (
            <p>
              아직 저장한 콘텐츠가 없습니다. 아래 다음 할 일에서 브랜드 방향과 기획을 준비하세요.
            </p>
          )}
          <Note>
            <p>{data.notice}</p>
            {!data.preparationInitialized && (
              <p>
                아직 초안 준비 기록이 없습니다. 화면을 열기만 해서는 초기화하거나 제작하지 않습니다.
              </p>
            )}
          </Note>
        </>
      )}
    </section>
  );
}
