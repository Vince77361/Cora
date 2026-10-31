'use client';
import { useEffect, useRef, useState } from 'react';
import type { ExecutionHistory as History } from '@/lib/cora/executions';
import { OperationsStatus } from './operations-status';
import { ExecutionDetail } from './execution-detail';
import { ExecutionStop } from './execution-stop';
export function ExecutionHistory({ actorId, clientId }: { actorId: string; clientId: string }) {
  const [data, setData] = useState<History | null>(null),
    [filter, setFilter] = useState(''),
    [kind, setKind] = useState(''),
    [q, setQ] = useState(''),
    [draft, setDraft] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const seq = useRef(0);
  async function refresh(before?: string) {
    const turn = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await fetch(
          '/api/cora/executions?' +
            new URLSearchParams({
              actorId,
              clientId,
              ...(filter ? { state: filter } : {}),
              ...(kind ? { kind } : {}),
              ...(q ? { q } : {}),
              ...(before ? { before } : {}),
            })
        ),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '기록을 불러오지 못했습니다.');
      if (turn === seq.current)
        setData(old => (before ? { ...v, runs: [...(old?.runs ?? []), ...v.runs] } : v));
    } catch (e) {
      if (turn === seq.current)
        setError(e instanceof Error ? e.message : '기록을 불러오지 못했습니다.');
    } finally {
      if (turn === seq.current) setBusy(false);
    }
  }
  useEffect(() => {
    setData(null);
    if (clientId) void refresh();
    return () => {
      seq.current++;
    };
  }, [actorId, clientId, filter, kind, q]);
  if (!clientId)
    return (
      <section>
        <h2>기획·제작 실행 기록</h2>
        <p>저장한 브랜드를 선택하면 실행 기록을 확인할 수 있습니다.</p>
      </section>
    );
  const planLink = (id: string, version: number) =>
    '/workspace?' +
    new URLSearchParams({ clientId, tab: 'campaign', planId: id, planVersion: String(version) });
  return (
    <>
      {data && <OperationsStatus data={data.operations} clientId={clientId} />}
      <section aria-label="기획·제작 실행 기록">
        <h2>기획·제작 실행 기록</h2>
        <p>
          원래 기획과 결과를 확인하세요. 브랜드 소유자는 처리 중인 요청의 결과 반영을 중지하거나,
          확정 실패한 기획 후보나 카드·캡션 묶음에서 현재 조건을 확인하고 별도 요청을 보낼 수
          있습니다. 자동 재시도와 공개 게시는 하지 않습니다.
        </p>
        <form
          className="row"
          onSubmit={e => {
            e.preventDefault();
            const value = draft.trim();
            if (value === q) void refresh();
            else setQ(value);
          }}
        >
          <label>
            기록 검색
            <input
              aria-label="기록 검색"
              maxLength={120}
              value={draft}
              disabled={busy}
              onChange={e => setDraft(e.target.value)}
              placeholder="기획·콘텐츠 제목 또는 실행 ID"
            />
          </label>
          <button disabled={busy} type="submit">
            기록 검색
          </button>
          <button
            disabled={busy || (!q && !kind && !filter && !draft)}
            type="button"
            onClick={() => {
              setDraft('');
              setQ('');
              setKind('');
              setFilter('');
            }}
          >
            검색 조건 초기화
          </button>
        </form>
        <div className="row">
          <label>
            실행 종류
            <select
              aria-label="실행 종류"
              disabled={busy}
              value={kind}
              onChange={e => setKind(e.target.value)}
            >
              <option value="">전체</option>
              <option value="proposal">기획 후보</option>
              <option value="batch">카드·캡션 제작</option>
              <option value="revision">부분 수정</option>
            </select>
          </label>
          <label>
            실행 상태
            <select
              aria-label="실행 상태"
              disabled={busy}
              value={filter}
              onChange={e => setFilter(e.target.value)}
            >
              <option value="">전체</option>
              <option value="running">처리 중</option>
              <option value="succeeded">결과 저장</option>
              <option value="failed">실패</option>
              <option value="unknown">응답 확인 필요</option>
            </select>
          </label>
          <button disabled={busy} onClick={() => void refresh()}>
            실행 상태 새로고침
          </button>
          <a
            href={
              '/api/cora/executions?' +
              new URLSearchParams({
                actorId,
                clientId,
                ...(filter ? { state: filter } : {}),
                ...(kind ? { kind } : {}),
                ...(q ? { q } : {}),
                download: '1',
              })
            }
          >
            현재 첫 페이지 JSON 내보내기
          </a>
        </div>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">기록 확인 중…</p>}
        {data && (
          <>
            <p className="muted">{data.notice}</p>
            <p className="muted">{data.searchNotice}</p>
            {data.filters.q && <p>적용된 검색어: {data.filters.q}</p>}
          </>
        )}
        {data?.runs.length === 0 && (
          <p>
            {filter || kind || q
              ? '이 검색 조건의 실행 기록이 없습니다.'
              : '기획·제작 실행 기록이 없습니다. 콘텐츠 기획에서 후보를 저장하고 선택한 버전을 제작하세요.'}
          </p>
        )}
        {data?.runs.map(r => (
          <article className="bubble" key={r.id}>
            <h3>
              {r.kind} · {r.status.label}
            </h3>
            <p>
              {r.createdAt}
              {r.finishedAt ? ' · 상태 기록 ' + r.finishedAt : ''}
            </p>
            <p>{r.status.next}</p>
            <p>
              브랜드 v{r.brandVersion ?? '미기록'} · 제작 설정 v{r.profileVersion ?? '미기록'}
            </p>
            {r.followupOf && (
              <p>
                이전 실패 실행 {r.followupOf}에서 별도로 요청한 기획·제작 작업입니다. 이전
                결과·승인을 대체하지 않습니다.
              </p>
            )}
            {r.provider && (
              <p>
                공급사 {r.provider} · 모델 {r.model ?? '미기록'}
              </p>
            )}
            <p>
              공급사 기록 비용:{' '}
              {r.cost === null ? '확인되지 않음' : r.cost + ' (통화·최종 정산 별도 확인)'}
            </p>
            {r.receiptAt && (
              <p>
                중지 후 공급사 응답 도착: {r.receiptAt} · 결과 본문은 저장·적용하지 않았습니다. 비용
                숫자는 최종 청구·환불 확인이 아닙니다.
              </p>
            )}
            {r.responseReceiptAt && !r.receiptAt && (
              <p>
                공급사 응답 확인: {r.responseReceiptAt} · 생성 결과는 적용하지 않았습니다. 응답의
                비용 정보만 보존하며 최종 청구·환불 확인은 별도입니다.
              </p>
            )}
            {r.canStop && (
              <ExecutionStop
                key={'stop:' + actorId + ':' + clientId + ':' + r.id}
                actorId={actorId}
                clientId={clientId}
                runId={r.id}
                onStopped={() => void refresh()}
              />
            )}
            {r.campaign && (
              <p>
                <a href={planLink(r.campaign.id, r.campaign.version)}>
                  실행 당시 기획 v{r.campaign.version} · {r.campaign.title} 열기 →
                </a>
              </p>
            )}
            {r.proposals.map(p => (
              <p key={p.id}>
                <a href={planLink(p.id, p.version)}>
                  기획 후보 v{p.version} · {p.title} 열기 →
                </a>
              </p>
            ))}
            {r.inputProjectVersion && (
              <p>
                수정 전 콘텐츠 v{r.inputProjectVersion} · 저장된 수정 결과 v
                {r.resultVersion ?? '없음'}
              </p>
            )}
            {r.results.map(v => (
              <p key={v.id}>
                <a href={'/studio?' + new URLSearchParams({ clientId, projectId: v.id })}>
                  현재 콘텐츠 v{v.version} · {v.title} 열기 →
                </a>
              </p>
            ))}
            {!r.results.length && !r.proposals.length && r.state === 'succeeded' && (
              <p>현재 브랜드에서 열 수 있는 결과가 없습니다. 삭제·브랜드 이동 여부를 확인하세요.</p>
            )}
            <p className="muted">
              콘텐츠 링크는 현재 수정본을 엽니다. 실행 당시 기획은 표시된 과거 버전을 엽니다.
            </p>
            <a
              href={
                '/api/cora/executions?' +
                new URLSearchParams({ actorId, clientId, id: r.id, download: '1' })
              }
            >
              이 실행 기록 JSON 내보내기
            </a>
            <ExecutionDetail
              key={actorId + ':' + clientId + ':' + r.id}
              actorId={actorId}
              clientId={clientId}
              runId={r.id}
            />
          </article>
        ))}
        {data?.next && (
          <button disabled={busy} onClick={() => void refresh(data.next!)}>
            이전 실행 기록 더 보기
          </button>
        )}
      </section>
    </>
  );
}
