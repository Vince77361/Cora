'use client';
import type { OperationsStatus as Status } from '@/lib/cora/operations-status';
const time = (value: string) => new Date(value).toLocaleString('ko-KR');
export function OperationsStatus({ data, clientId }: { data: Status; clientId: string }) {
  const states: Record<string, string> = {
    running: '처리 중',
    succeeded: '결과 저장',
    failed: '실패',
    unknown: '응답 확인 필요',
  };
  return (
    <section aria-label="제작 운영 상태">
      <h2>제작 운영 상태</h2>
      <p className="muted">확인 시각 {time(data.observedAt)} · 최근24시간</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          [data.clientCalls, '브랜드 기획·제작 예약'],
          [data.accountCalls, '계정 전체 공통 예약'],
        ].map(([raw, label]) => {
          const v = raw as Status['clientCalls'];
          return (
            <div className="rounded-lg border p-3" key={String(label)}>
              <h3>{String(label)}</h3>
              <p>
                {v.used}/{v.limit}회 · 남은 {v.remaining}회
              </p>
              <p>
                {v.nextSlotAt
                  ? '다음 슬롯 예상: ' + time(v.nextSlotAt)
                  : '호출 수 한도에 여유가 있습니다.'}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-3">
        최근 예약 상태:{' '}
        {Object.entries(states)
          .map(([id, label]) => label + ' ' + (data.states.find(v => v.state === id)?.count ?? 0))
          .join(' / ')}
      </p>
      <p>
        전체 처리 중 {data.running}건 · 후보 재고 {data.inventory.used}/{data.inventory.limit}개 ·
        다음 묶음 {data.inventory.batchSize}개
        {data.inventory.availableForBatch ? '를 넣을 재고 여유 있음' : '를 넣을 재고 여유 없음'}
      </p>
      <p>
        반복 제작: {data.automatic.configured ? '브랜드 설정 켜짐' : '브랜드 설정 꺼짐'} ·{' '}
        {data.automatic.serverEnabled ? '서버 실행 게이트 켜짐' : '서버 실행 게이트 꺼짐'}
        {data.automatic.nextAt ? ' · 설정된 다음 시각 ' + time(data.automatic.nextAt) : ''}
      </p>
      <p className="muted">
        {data.notice} 재고 여유와 호출 여유는 자료·브리프·권한·응답 품질 확인을 대체하지 않습니다.
        금액 예산 상한은 아직 제공하지 않습니다.
      </p>
      <div className="row">
        <a href={'/prepare?' + new URLSearchParams({ clientId })}>설정·결과함 확인 →</a>
        <a href={'/workspace?' + new URLSearchParams({ clientId, tab: 'campaign' })}>
          기획과 입력 확인 →
        </a>
      </div>
    </section>
  );
}
