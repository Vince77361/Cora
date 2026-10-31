import type { ExecutionDetail } from '@/lib/cora/execution-detail';
const localTime = (value: string) =>
  new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
export function ExecutionNext({ data }: { data: ExecutionDetail['next'] }) {
  return (
    <section aria-label="다음 작업 전에 확인" className="my-4 min-w-0 rounded-lg border p-3">
      <h3>다음 작업 전에 확인</h3>
      <p className="muted">{data.notice}</p>
      <p>확인 시각: {localTime(data.observedAt)}</p>
      <div className="my-3 grid gap-2 sm:grid-cols-2">
        {data.changes.map(c => (
          <div key={c.label} className="min-w-0 rounded border p-3">
            <b>
              {c.label} ·{' '}
              {c.changed === null ? '당시 값 미기록' : c.changed ? '변경됨' : '기록과 같음'}
            </b>
            <p className="break-all">
              당시 {c.recorded ?? '미기록'} → 현재 {c.current ?? '확인할 수 없음'}
            </p>
          </div>
        ))}
      </div>
      <h4>현재 확인할 사항</h4>
      {data.blockers.length ? (
        <ul className="my-2 list-disc pl-5">
          {data.blockers.map(b => (
            <li key={b.code}>{b.message}</li>
          ))}
        </ul>
      ) : (
        <p>
          현재 확인한 한도·진행 상태에서 차단 사유는 없습니다. 자료·입력·비용을 확인하고 새 요청
          여부를 직접 결정하세요.
        </p>
      )}
      <p>
        브랜드 호출 {data.quotas.client.used}/{data.quotas.client.limit} · 계정 전체{' '}
        {data.quotas.account.used}/{data.quotas.account.limit}
      </p>
      {data.quotas.client.nextSlotAt && (
        <p>브랜드 다음 예약 여유 예상: {localTime(data.quotas.client.nextSlotAt)}</p>
      )}
      {data.quotas.account.nextSlotAt && (
        <p>계정 다음 예약 여유 예상: {localTime(data.quotas.account.nextSlotAt)}</p>
      )}
      <div className="my-3 grid gap-3 sm:grid-cols-2">
        {data.links.map((l, i) => (
          <div className="min-w-0 rounded border p-3" key={i}>
            <a href={l.href}>{l.label} →</a>
            <p>{l.reason}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
