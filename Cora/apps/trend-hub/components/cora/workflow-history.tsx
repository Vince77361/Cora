'use client';
import { useEffect, useRef, useState } from 'react';
import type { WorkflowHistory as History } from '@/lib/cora/workflow-history';
import { ExecutionStop } from './execution-stop';
import { ExecutionHistory } from './execution-history';
import {
  Panel,
  Toolbar,
  Field,
  Stats,
  Badge,
  List,
  ListRow,
  Empty,
  Disclosure,
  Note,
  Menu,
  shortDateTime,
} from './ui';

const tone = (state: string) =>
  state === 'succeeded'
    ? 'success'
    : state === 'failed'
      ? 'danger'
      : state === 'unknown'
        ? 'warn'
        : state === 'running'
          ? 'info'
          : 'neutral';

/** 작업 기록: 조건 → 숫자 → 목록. 비용 집계와 긴 안내는 한 단계 아래로 접는다. */
export function WorkflowHistory({ actorId, clientId }: { actorId: string; clientId: string }) {
  const [data, setData] = useState<History | null>(null),
    [kind, setKind] = useState(''),
    [state, setState] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [production, setProduction] = useState(false);
  const seq = useRef(0);
  const query = (before?: string) =>
    new URLSearchParams({
      actorId,
      clientId,
      view: 'workflow',
      ...(kind ? { kind } : {}),
      ...(state ? { state } : {}),
      ...(before ? { before } : {}),
    });
  async function read(before?: string) {
    const turn = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/cora/executions?' + query(before)),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '작업 기록을 읽지 못했습니다.');
      if (turn === seq.current)
        setData(old => (before ? { ...v, runs: [...(old?.runs ?? []), ...v.runs] } : v));
    } catch (e) {
      if (turn === seq.current)
        setError(e instanceof Error ? e.message : '작업 기록을 읽지 못했습니다.');
    } finally {
      if (turn === seq.current) setBusy(false);
    }
  }
  useEffect(() => {
    setData(null);
    if (clientId) void read();
    return () => {
      seq.current++;
    };
  }, [actorId, clientId, kind, state]);
  if (!clientId)
    return (
      <Panel title="작업 기록">
        <Empty>브랜드를 선택하면 작업 기록을 확인할 수 있습니다.</Empty>
      </Panel>
    );
  const cost = data?.costCoverage;
  return (
    <>
      <Panel
        title="작업 기록"
        label="통합 작업 기록"
        description="어떤 작업이 저장됐고, 어디서 검토를 이어가야 하는지 확인하세요."
        actions={
          <>
            <button disabled={busy} onClick={() => void read()}>
              새로고침
            </button>
            <Menu align="end" label="더보기">
              <a href={'/api/cora/executions?' + query() + '&download=1'}>
                <span>첫 페이지 JSON 내보내기</span>
              </a>
              <button
                type="button"
                disabled={busy || (!kind && !state)}
                onClick={() => {
                  setKind('');
                  setState('');
                }}
              >
                <span>조건 초기화</span>
              </button>
            </Menu>
          </>
        }
      >
        <Toolbar>
          <Field label="작업 종류">
            <select
              aria-label="통합 작업 종류"
              disabled={busy}
              value={kind}
              onChange={e => setKind(e.target.value)}
            >
              <option value="">전체</option>
              {data?.privateAccess && (
                <>
                  <option value="chat">컨셉·목표 대화</option>
                  <option value="strategy">계정 방향 제안</option>
                  <option value="brand_profile">브랜드 프로필 검토</option>
                  <option value="brand_memory">브랜드 기억 검토</option>
                </>
              )}
              <option value="proposal">기획 후보</option>
              <option value="batch">카드·캡션 제작</option>
              <option value="revision">부분 수정</option>
            </select>
          </Field>
          <Field label="상태">
            <select
              aria-label="통합 작업 상태"
              disabled={busy}
              value={state}
              onChange={e => setState(e.target.value)}
            >
              <option value="">전체</option>
              <option value="running">처리 중</option>
              <option value="succeeded">결과 저장</option>
              <option value="failed">실패</option>
              <option value="unknown">응답 확인 필요</option>
            </select>
          </Field>
        </Toolbar>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">작업 기록 확인 중…</p>}
        {data && (
          <Stats
            items={[
              { label: '전체', value: data.counts.all },
              {
                label: '처리 중',
                value: data.counts.running,
                tone: data.counts.running ? 'info' : 'neutral',
              },
              { label: '결과 저장', value: data.counts.succeeded },
              {
                label: '실패',
                value: data.counts.failed,
                tone: data.counts.failed ? 'danger' : 'neutral',
              },
              {
                label: '응답 확인',
                value: data.counts.unknown,
                tone: data.counts.unknown ? 'warn' : 'neutral',
              },
            ]}
          />
        )}
        {cost && (
          <Disclosure
            title={
              <>
                비용 기록 확인
                {cost.counts.unresolvedUnknownCosts > 0 && (
                  <Badge tone="warn">대조 필요 {cost.counts.unresolvedUnknownCosts}</Badge>
                )}
              </>
            }
          >
            <Stats
              items={[
                { label: 'AI 요청', value: cost.counts.aiRuns },
                { label: '직접 작성', value: cost.counts.manualRuns },
                { label: '비용 숫자 기록', value: cost.counts.recordedCosts },
                {
                  label: '비용 미확인',
                  value: cost.counts.unknownCosts,
                  tone: cost.counts.unknownCosts ? 'warn' : 'neutral',
                },
              ]}
            />
            <p className="ui-caption">
              현재 조건 {cost.counts.matchedRuns}건 · 0 기록 {cost.counts.zeroCostRecords}건 ·
              실패·응답 확인 중 비용 미확인 {cost.counts.unresolvedUnknownCosts}건(공급사 기록과
              대조할 대상)
            </p>
            <List>
              {cost.byKind.map(c => (
                <ListRow
                  key={c.kind}
                  title={c.title}
                  meta={`AI ${c.aiRuns} · 직접 작성 ${c.manualRuns} · 숫자 기록 ${c.recordedCosts}(0 기록 ${c.zeroCostRecords}) · 미확인 ${c.unknownCosts}`}
                />
              ))}
            </List>
            <Note>
              <p>{cost.notice}</p>
              <p>
                현재 조회 기준 · JSON 내보내기에는 이 조건 전체의 집계와 첫 페이지 기록이
                들어갑니다.
              </p>
            </Note>
          </Disclosure>
        )}
        {data && (
          <Note>
            <p>{data.notice}</p>
            <p>{data.readNotice}</p>
          </Note>
        )}
      </Panel>

      {data && (
        <Panel title="기록" label="작업 기록 목록">
          {data.runs.length === 0 ? (
            <Empty>이 조건의 작업 기록이 없습니다.</Empty>
          ) : (
            <List>
              {data.runs.map(r => (
                <ListRow
                  key={r.key}
                  title={r.title}
                  badge={<Badge tone={tone(r.state)}>{r.statusLabel}</Badge>}
                  meta={
                    <>
                      <time dateTime={r.createdAt}>{shortDateTime(r.createdAt)}</time> ·{' '}
                      {r.method === 'human' ? '직접 작성' : 'AI 요청'}
                      {r.decision ? ' · ' + r.decision : ''}
                      {r.method === 'ai' && (
                        <> · 비용 {r.cost === null ? '확인되지 않음' : r.cost}</>
                      )}
                    </>
                  }
                  actions={
                    r.productionRunId ? (
                      <button onClick={() => setProduction(true)}>상세·복구</button>
                    ) : (
                      <a className="ui-link" href={r.href}>
                        열기
                      </a>
                    )
                  }
                >
                  <p>{r.next}</p>
                  {r.storedState !== r.state && (
                    <p className="ui-caption">
                      저장된 상태: {r.storedState}. 시간 경과 또는 중단 기록에 따라 응답 확인이
                      필요합니다. 이 조회는 원래 상태를 바꾸지 않습니다.
                    </p>
                  )}
                  {r.canStop &&
                    r.id &&
                    ['chat', 'brand_profile', 'brand_memory'].includes(r.kind) && (
                      <ExecutionStop
                        actorId={actorId}
                        clientId={clientId}
                        runId={r.id}
                        kind={r.kind as 'chat' | 'brand_profile' | 'brand_memory'}
                        onStopped={() => void read()}
                      />
                    )}
                  {(r.id || r.provider) && (
                    <Disclosure title="기술 정보">
                      {r.id && <p className="ui-caption">실행 ID {r.id}</p>}
                      {r.method === 'ai' && (
                        <p className="ui-caption">
                          응답에 기록된 비용:{' '}
                          {r.cost === null
                            ? '확인되지 않음'
                            : r.cost + ' (통화·최종 정산 별도 확인)'}
                          {r.provider ? ' · ' + r.provider : ''}
                          {r.model ? ' / ' + r.model : ''}
                        </p>
                      )}
                    </Disclosure>
                  )}
                </ListRow>
              ))}
            </List>
          )}
          {data.next && (
            <button className="ui-more" disabled={busy} onClick={() => void read(data.next!)}>
              이전 기록 더 보기
            </button>
          )}
        </Panel>
      )}

      <Panel
        title="기획·제작 상세와 복구"
        description="기획 버전·콘텐츠 결과·실행 중지·확정 실패 후 별도 요청은 상세기록에서 확인하세요."
        actions={
          <button aria-expanded={production} onClick={() => setProduction(!production)}>
            {production ? '접기' : '열기'}
          </button>
        }
      />
      {production && <ExecutionHistory actorId={actorId} clientId={clientId} />}
    </>
  );
}
