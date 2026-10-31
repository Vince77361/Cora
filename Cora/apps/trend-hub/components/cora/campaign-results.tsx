'use client';
import { Note } from './note';
import { useEffect, useRef, useState } from 'react';
import type { CampaignResults } from '@/lib/cora/campaign-results';
import { SavedContentExport } from './saved-content-export';
import { studioLink } from '@/lib/cora/workspace-links';
const status: Record<string, string> = {
  running: '처리 중 기록',
  succeeded: '초안 저장 기록',
  failed: '실패 이력',
  unknown: '응답 불명',
  draft: '초안',
  review: '검토 중',
  ready: '내 검토 완료',
};
export function CampaignResultLinks({
  actorId,
  clientId,
  planId,
  version,
  blocked,
}: {
  actorId: string;
  clientId: string;
  planId: string;
  version: number;
  blocked: boolean;
}) {
  const [data, setData] = useState<CampaignResults | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const seq = useRef(0);
  useEffect(
    () => () => {
      seq.current++;
    },
    []
  );
  async function read() {
    const n = ++seq.current;
    setData(null);
    setError('');
    setLoading(true);
    try {
      const r = await fetch(
          '/api/cora/campaign-results?' +
            new URLSearchParams({ actorId, clientId, planId, version: String(version) }),
          { cache: 'no-store' }
        ),
        v = await r.json();
      if (n !== seq.current) return;
      if (!r.ok) throw new Error(v.error ?? '결과 조회 실패');
      if (v.planId !== planId || v.version !== version || v.clientId !== clientId)
        throw new Error('기획 버전이 일치하지 않습니다.');
      setData(v);
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : '결과 조회 실패');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }
  const project = (p: NonNullable<CampaignResults['handoff']>['projects'][number], key: string) => (
    <li key={key}>
      {p.available ? (
        <>
          <a
            href={studioLink({ clientId, projectId: p.id })}
            aria-disabled={blocked}
            onClick={e => {
              if (blocked) e.preventDefault();
            }}
          >
            {p.title || '제목 없는 콘텐츠'}
          </a>{' '}
          · 현재 v{p.currentVersion} · {status[p.workStatus ?? ''] ?? '상태 확인 필요'} · 현재 유효
          콘텐츠 피드백 {p.feedbackCount === null ? '기록 모듈 없음' : p.feedbackCount + '개'}
        </>
      ) : (
        <>삭제되었거나 이 브랜드에서 이용할 수 없는 콘텐츠 · 다시 만들지 않습니다.</>
      )}
      {p.available && p.currentVersion !== null && (
        <SavedContentExport
          key={actorId + ':' + clientId + ':' + p.id + ':' + p.currentVersion}
          actorId={actorId}
          clientId={clientId}
          projectId={p.id}
          version={p.currentVersion}
          blocked={blocked || loading}
        />
      )}
      <small className="block">
        {p.savedVersion === null
          ? '최초 저장 버전이 기록되지 않은 과거 결과'
          : '이 요청의 최초 저장 v' + p.savedVersion}{' '}
        · 현재 편집본 및 게시 승인과 구분해 확인하세요.
      </small>
    </li>
  );
  return (
    <section aria-label="기획 버전의 제작 결과" className="notice">
      <h3>기획 v{version}에서 이어지는 콘텐츠</h3>
      <p>저장된 이 버전의 제작 기록만 확인합니다. 미저장 수정 문안은 결과에 반영되지 않습니다.</p>
      <button disabled={loading || blocked} onClick={() => void read()}>
        이 기획 버전의 결과 확인
      </button>
      {loading && <p role="status">결과 기록 확인 중…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <p>
            이 기획 버전의 초안 실행 {data.runCount}개 · 최근 {data.runs.length}개 표시
          </p>
          {data.runs.map(r => (
            <div key={r.id}>
              <p>
                {r.createdAt} · {status[r.state] ?? '상태 확인 필요'}
              </p>
              <ul>{r.projects.map((p, i) => project(p, r.id + ':' + i))}</ul>
              {!r.projects.length && (
                <p>저장 콘텐츠 영수증 없음 · 성공 여부를 새로 추정하지 않습니다.</p>
              )}
            </div>
          ))}
          {data.handoff && (
            <div>
              <p>
                제작 요청 · {data.handoff.status === 'cancelled' ? '취소 이력' : '요청 대기 이력'} ·{' '}
                {data.handoff.resultId ? '콘텐츠 초안 제출 영수증 있음' : '결과 제출 영수증 없음'}
              </p>
              <ul>{data.handoff.projects.map((p, i) => project(p, 'handoff:' + i))}</ul>
            </div>
          )}
          {!data.runCount && !data.handoff && (
            <p>
              이 기획 버전에는 제작 기록이 없습니다. 다른 버전의 결과를 대신 표시하거나 제작을
              실행하지 않습니다.
            </p>
          )}
          <Note>
            <p>
              실행·제출 이력은 렌더 파일·영상·사실 확인·공개 게시 성공 증거가 아닙니다. 피드백 수는
              현재 콘텐츠에 연결된 유효 기록이며 최초 버전의 피드백 수가 아닙니다.
            </p>
          </Note>
        </>
      )}
    </section>
  );
}
