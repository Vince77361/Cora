'use client';
import { useEffect, useRef, useState } from 'react';
import {
  appendBudgetPage,
  budgetBlockers,
  reservationRemaining,
  reservationStatus,
  settlementLines,
  type BudgetResponse,
} from '@/lib/ai/budget-view';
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
  shortDateTime,
} from '@/components/ui/primitives';
import { ApiError, toErrorMessage } from '@/lib/http/errors';
import { apiFetch } from '@/lib/api/client';
const won = (n: number) => n.toLocaleString('ko-KR') + '원';
export function MoneyBudgetPanel({
  actorId,
  onIdentityLost,
}: {
  actorId: string;
  onIdentityLost: () => void;
}) {
  const [data, setData] = useState<BudgetResponse | null>(null),
    [month, setMonth] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const seq = useRef(0),
    actor = useRef(actorId);
  actor.current = actorId;
  useEffect(() => {
    setData(null);
    setMonth('');
    setError('');
    setBusy(false);
    return () => {
      seq.current++;
    };
  }, [actorId]);
  async function read(before?: string) {
    if (busy) return;
    const n = ++seq.current,
      id = actorId;
    setBusy(true);
    setError('');
    try {
      const q = new URLSearchParams({
        actorId: id,
        records: '1',
        ...(month ? { period: month } : {}),
        ...(before ? { before } : {}),
      });
      let v: BudgetResponse;
      try {
        v = await apiFetch<BudgetResponse>('/api/cora/budget?' + q);
      } catch (e) {
        if (actor.current !== id || seq.current !== n) return;
        if (e instanceof ApiError && (e.status === 401 || e.status === 409)) onIdentityLost();
        throw new Error(toErrorMessage(e, '비용 예약 기록을 읽지 못했습니다.'));
      }
      if (actor.current !== id || seq.current !== n) return;
      if (v.scope !== 'own-account' || !v.history || (month && v.history.period !== month))
        throw new Error('조회 계정이나 월을 확인하지 못했습니다.');
      const next = appendBudgetPage(data, v, before);
      setData(next);
      setMonth(next.history.period);
    } catch (e) {
      if (actor.current === id && seq.current === n) {
        setData(null);
        setError(e instanceof Error ? e.message : '예약 조회 실패');
      }
    } finally {
      if (actor.current === id && seq.current === n) setBusy(false);
    }
  }
  const b = data?.budget,
    h = data?.history,
    remaining = b ? reservationRemaining(b) : null;
  // 조회 월 → 이번 달 숫자 → 선택 월 기록(목록) → 사용량 근거·긴 안내는 접는다.
  return (
    <Panel
      title="월별 비용 예약"
      label="내 계정의 월별 비용 예약"
      description="내 계정의 모든 브랜드·개인 AI 요청 예약입니다. 다른 팀원 기록은 포함하지 않습니다."
      actions={
        <button disabled={busy} onClick={() => void read()}>
          {data ? '새로고침' : '불러오기'}
        </button>
      }
    >
      <Toolbar>
        <Field label="조회 월 (한국 시간)">
          <input
            aria-label="예약 조회 월"
            type="month"
            min="1000-01"
            max="9999-11"
            value={month}
            disabled={busy}
            onChange={e => {
              seq.current++;
              setMonth(e.target.value);
              setData(null);
              setError('');
            }}
          />
        </Field>
      </Toolbar>
      {busy && <p role="status">예약 기록 확인 중…</p>}
      {error && <p role="alert">{error}</p>}
      {!data && !busy && !error && (
        <Empty>
          불러오기를 누르면 이번 달 설정과 선택한 월의 기록을 읽습니다. 설정이나 예약액은 바뀌지
          않습니다.
        </Empty>
      )}
      {b && h && (
        <>
          <div aria-label="현재 월 예약 설정">
            <h3 className="ui-subhead">이번 달 · {b.period}</h3>
            <Stats
              items={[
                { label: '예약액', value: won(b.reservedWon) },
                {
                  label: '남은 여유',
                  value: remaining === null ? '—' : won(remaining),
                  tone: remaining !== null && remaining <= 0 ? 'danger' : 'neutral',
                },
                {
                  label: '월 한도',
                  value: b.monthlyLimitWon !== null ? won(b.monthlyLimitWon) : '미설정',
                },
                { label: '기록', value: b.trackedCalls + '건' },
              ]}
            />
            {(b.untrackedCalls > 0 || b.invalidRecords > 0) && (
              <p className="ui-caption">
                예약 누락 {b.untrackedCalls}건 · 손상 {b.invalidRecords}건
              </p>
            )}
            {b.monthlyLimitWon !== null ? (
              <p className="ui-caption">호출당 예약 {won(b.perCallReserveWon!)}</p>
            ) : (
              <p className="ui-caption">
                {b.enabled
                  ? '서버 예약 설정 확인 필요'
                  : '월 금액 예약 한도가 설정되지 않았습니다. 무료 또는 무제한을 뜻하지 않습니다.'}
              </p>
            )}
            {b.blocked && (
              <p role="status">
                {budgetBlockers[b.blocked] ?? '현재 조건에서 새 AI 요청이 차단됩니다.'}
              </p>
            )}
          </div>
          <Disclosure
            title={
              <>
                선택한 월의 기록 · {h.period}
                <Badge>{h.records.length}건</Badge>
              </>
            }
          >
            <div aria-label="선택 월 예약 기록">
              <p className="ui-caption">
                {h.reservationTotalComplete ? '전체 예약 기록 합계' : '확인된 일부 예약액'}{' '}
                {won(h.totals.reservedWon)} · 기록 {h.totals.trackedCalls}건 · 예약 누락{' '}
                {h.totals.untrackedCalls}건 · 손상 {h.totals.invalidRecords}건
              </p>
              {!h.reservationTotalComplete && (
                <p className="ui-caption">
                  누락·손상 기록 때문에 전체 금액을 확정할 수 없습니다. 0원이나 예약 해제로 처리하지
                  않습니다.
                </p>
              )}
              {h.records.length ? (
                <List>
                  {h.records.map(r => (
                    <ListRow
                      key={r.id}
                      title={r.title}
                      badge={<Badge>{reservationStatus[r.status]}</Badge>}
                      meta={
                        <>
                          <time dateTime={r.createdAt}>{shortDateTime(r.createdAt)}</time> ·{' '}
                          {r.clientId ? '브랜드 작업' : '개인 작업'} ·{' '}
                          {r.reservation
                            ? '예약 ' + won(r.reservation.reservedWon)
                            : '예약액 확인 불가'}
                        </>
                      }
                    >
                      <Disclosure title="기술 정보">
                        <p className="ui-caption">
                          기록 ID {r.id}
                          {r.reservation
                            ? ' · 당시 월 한도 ' + won(r.reservation.monthlyLimitWon)
                            : ''}
                        </p>
                      </Disclosure>
                    </ListRow>
                  ))}
                </List>
              ) : (
                <Empty>선택한 월에 저장된 호출 예약 기록이 없습니다.</Empty>
              )}
              {h.next && (
                <button className="ui-more" disabled={busy} onClick={() => void read(h.next!)}>
                  이전 예약 기록 더 보기
                </button>
              )}
              <p className="ui-caption">
                합계는 선택 월 전체 기준입니다. 페이지를 읽는 사이 새 기록이 등록되면 합계가 바뀔 수
                있습니다.
              </p>
            </div>
          </Disclosure>
          {data.settlement && (
            <Disclosure title={'사용량·비용 근거 · ' + data.settlement.period}>
              <div aria-label="선택 월 사용량과 정산 근거">
                <dl className="ui-kv">
                  {settlementLines(data.settlement).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                {data.settlement.conflicts.calls > 0 && (
                  <p role="status">
                    같은 호출에 서로 다른 금액 기록 {data.settlement.conflicts.records}건이 있어
                    처음 기록을 유지하고 정산을 확정하지 않습니다.
                  </p>
                )}
                {data.settlement.invalidRecords > 0 && (
                  <p role="status">
                    읽을 수 없는 근거 기록 {data.settlement.invalidRecords}건은 합계에서 제외했고
                    0원으로 처리하지 않았습니다.
                  </p>
                )}
                <p className="ui-caption">{data.settlementNote}</p>
              </div>
            </Disclosure>
          )}
        </>
      )}
      <Note>
        <p>
          실제 청구액:{' '}
          {data?.settlement?.settlementVerified ? '선택 월 전체 청구서 대조 완료' : '미확인'} ·
          정산: {data?.settlement?.settlementVerified ? '선택 월 확인' : '미검증'} · 공급사 실제
          과금 상한: 미검증.
        </p>
        <p>
          원화 예약액은 공급사 가격·환율·청구액을 검증한 값이 아닙니다. 실패·중단·비용 미확인도
          예약을 유지합니다. 이 화면은 예약 조회만 하며 호출 결과의 성공·실패를 판정하지 않습니다.
        </p>
      </Note>
    </Panel>
  );
}
