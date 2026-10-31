'use client';
import { CampaignFollowup } from './campaign-followup';
import { useEffect, useRef, useState } from 'react';
import { ExecutionFollowup } from './execution-followup';
import { ExecutionNext } from './execution-next';
import type { ExecutionDetail as Detail } from '@/lib/cora/execution-detail';
type Content = Detail['outputs'][number]['current'];
function TextVersion({ label, value }: { label: string; value: Content | null }) {
  return (
    <div className="min-w-0 rounded-lg border p-3">
      <h4>
        {label}
        {value ? ' · v' + value.version : ''}
      </h4>
      {!value ? (
        <p>저장된 해당 버전을 확인할 수 없습니다. 현재 내용으로 대신 표시하지 않습니다.</p>
      ) : (
        <>
          <b>{value.content.title}</b>
          {value.content.slides.map((s, i) => (
            <div key={i} className="my-3">
              <b>
                카드 {i + 1} · {s.headline}
              </b>
              <p className="whitespace-pre-wrap break-words">{s.body}</p>
            </div>
          ))}
          <b>캡션</b>
          <p className="whitespace-pre-wrap break-words">{value.content.caption}</p>
        </>
      )}
    </div>
  );
}
export function ExecutionDetail({
  actorId,
  clientId,
  runId,
}: {
  actorId: string;
  clientId: string;
  runId: string;
}) {
  const identity = actorId + ':' + clientId + ':' + runId,
    live = useRef(identity),
    seq = useRef(0);
  live.current = identity;
  const [open, setOpen] = useState(false),
    [data, setData] = useState<{ key: string; value: Detail } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setOpen(false);
    setData(null);
    setError('');
    setBusy(false);
    return () => {
      seq.current++;
    };
  }, [identity]);
  const query = new URLSearchParams({ actorId, clientId, id: runId, detail: '1' });
  async function read() {
    const key = identity,
      n = ++seq.current;
    setOpen(true);
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/executions?' + query, { cache: 'no-store' }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '실행 상세를 확인하지 못했습니다.');
      if (live.current === key && seq.current === n) setData({ key, value: v });
    } catch (e) {
      if (live.current === key && seq.current === n) {
        setData(null);
        setError(e instanceof Error ? e.message : '상세 조회 실패');
      }
    } finally {
      if (live.current === key && seq.current === n) setBusy(false);
    }
  }
  const detail = data?.key === identity ? data.value : null;
  return (
    <div className="mt-3">
      <button disabled={busy} onClick={() => (open ? setOpen(false) : void read())}>
        {open ? '실행 입력·결과 비교 닫기' : '실행 입력·결과 비교'}
      </button>
      {open && (
        <section aria-label="실행 입력·결과 비교" className="mt-3 min-w-0 rounded-lg border p-4">
          <h3>실행 입력·저장 결과 비교</h3>
          {busy && <p role="status">저장된 기록 확인 중…</p>}
          {error && <p role="alert">{error}</p>}
          {detail && (
            <>
              <p>{detail.notice}</p>
              <p>
                기록 상태: {detail.run.status.label} · {detail.run.status.next}
              </p>
              <h4 className="mt-3">당시 입력 요약</h4>
              {!detail.input ? (
                <p>
                  이 실행에는 당시 입력 요약이 기록되지 않았습니다. 현재 제작 설정을 당시 값으로
                  사용하지 않습니다.
                </p>
              ) : (
                <>
                  <p>
                    요청 수량 {detail.input.count ?? '미기록'} · 콘텐츠당 카드 수{' '}
                    {detail.input.slideCount ?? '미기록'}
                  </p>
                  {detail.input.sources.length > 0 ? (
                    <ul>
                      {detail.input.sources.map((s, i) => (
                        <li className="break-words" key={i}>
                          {s.title} · {s.id}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>자료 제목 요약 없음. 자료를 사용하지 않았다는 뜻은 아닙니다.</p>
                  )}
                  {detail.input.target && (
                    <p>
                      수정 대상:{' '}
                      {{
                        headline: '첫 카드 제목',
                        first: '첫 카드',
                        body: '본문',
                        caption: '캡션',
                      }[detail.input.target] ?? detail.input.target}{' '}
                      · 기억 범위:{' '}
                      {detail.input.scope === 'brand'
                        ? '브랜드 전체'
                        : detail.input.scope === 'content'
                          ? '이번 콘텐츠'
                          : '미기록'}
                    </p>
                  )}
                  {detail.input.note !== null && (
                    <p className="whitespace-pre-wrap break-words">
                      수정 요청: {detail.input.note}
                    </p>
                  )}
                </>
              )}
              {detail.outputs.map(out => (
                <div className="my-4" key={out.id}>
                  <p>
                    이 실행의 저장 결과{' '}
                    {out.producedVersion ? 'v' + out.producedVersion : '버전 미기록'} · 현재 v
                    {out.current.version}
                  </p>
                  <div
                    className={
                      'grid min-w-0 gap-3 ' +
                      (detail.priorContent ? 'lg:grid-cols-3' : 'lg:grid-cols-2')
                    }
                  >
                    {detail.priorContent && (
                      <TextVersion label="수정 요청 전" value={detail.priorContent} />
                    )}
                    <TextVersion label="이 실행에서 저장한 결과" value={out.produced} />
                    <TextVersion label="현재 저장된 내용" value={out.current} />
                  </div>
                  <p>
                    <a href={'/studio?' + new URLSearchParams({ clientId, projectId: out.id })}>
                      현재 콘텐츠 편집·검토로 이동 →
                    </a>
                  </p>
                </div>
              ))}
              {!detail.outputs.length && (
                <p>
                  현재 브랜드에서 비교할 콘텐츠 결과가 없습니다. 기획 후보는 위의 기획 링크에서
                  확인하세요. 실패·미저장·삭제·브랜드 이동을 결과 저장으로 해석하지 않습니다.
                </p>
              )}
              <ExecutionNext data={detail.next} />
              {detail.run.canFollowup && (
                <ExecutionFollowup
                  key={identity}
                  actorId={actorId}
                  clientId={clientId}
                  runId={runId}
                />
              )}
              {detail.run.canProposalFollowup && (
                <CampaignFollowup
                  key={'proposal:' + identity}
                  actorId={actorId}
                  clientId={clientId}
                  runId={runId}
                />
              )}
              <div className="row">
                <button disabled={busy} onClick={() => void read()}>
                  상세 기록 다시 읽기
                </button>
                <a href={'/api/cora/executions?' + query + '&download=1'}>
                  이 입력·결과 비교 JSON 내보내기
                </a>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
