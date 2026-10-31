'use client';
import { useEffect, useRef, useState } from 'react';
import type { CampaignEntry } from '@/lib/cora/campaign-model';
import type { ProductionRequestView } from '@/lib/cora/production-request-model';
import { SavedContentExport } from './saved-content-export';
import { studioLink } from '@/lib/cora/workspace-links';
export function ProductionRequestQueue({
  actorId,
  clientId,
  owner,
  selected,
  blocked,
}: {
  actorId: string;
  clientId: string;
  owner: boolean;
  selected: CampaignEntry | null;
  blocked: boolean;
}) {
  const [requests, setRequests] = useState<ProductionRequestView[]>([]),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<
    | { action: 'enqueue'; id: string; version: number; title: string }
    | { action: 'cancel'; id: string; version: number; title: string }
    | null
  >(null);
  const mounted = useRef(false),
    sequence = useRef(0),
    inflight = useRef(false);
  const query = (id?: string) => new URLSearchParams({ actorId, clientId, ...(id ? { id } : {}) });
  async function reload() {
    const seq = ++sequence.current,
      r = await fetch('/api/cora/production-requests?' + query(), { cache: 'no-store' }),
      v = await r.json();
    if (!r.ok) throw new Error(v.error ?? '제작 요청을 읽지 못했습니다.');
    if (mounted.current && seq === sequence.current) setRequests(v.requests);
  }
  useEffect(() => {
    mounted.current = true;
    reload().catch(e => {
      if (mounted.current) setMessage(e.message);
    });
    return () => {
      mounted.current = false;
      sequence.current++;
    };
  }, [actorId, clientId]);
  async function submit() {
    if (!confirmation || inflight.current) return;
    const pending = confirmation;
    inflight.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (
        pending.action === 'enqueue' &&
        (blocked || selected?.id !== pending.id || selected.version !== pending.version)
      )
        throw new Error('화면의 기획이 바뀌었습니다. 현재 선택을 다시 확인하세요.');
      const payload =
        pending.action === 'enqueue'
          ? { action: 'enqueue', campaignId: pending.id, campaignVersion: pending.version }
          : { action: 'cancel', id: pending.id, version: pending.version };
      const r = await fetch('/api/cora/production-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, actorId, clientId, confirm: true }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '제작 요청을 저장하지 못했습니다.');
      if (!mounted.current) return;
      setConfirmation(null);
      await reload();
      setMessage(
        pending.action === 'cancel'
          ? '요청을 취소했습니다. 저장한 기획·기존 결과·호출 예약은 유지합니다.'
          : v.request?.status === 'cancelled'
            ? '이 기획 버전의 요청은 이미 취소됐습니다. 다시 요청하려면 기획을 검토하고 새 버전으로 저장·선택하세요.'
            : v.reused
              ? '같은 버전의 기존 요청을 열었습니다. 요청을 중복 생성하지 않았습니다.'
              : '기획·브랜드 규칙·선택 출처를 고정해 제작 요청함에 저장했습니다. 제작·과금·예약·게시를 실행하지 않았습니다.'
      );
    } catch (e) {
      if (mounted.current) setMessage(e instanceof Error ? e.message : '요청 실패');
    } finally {
      inflight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <section aria-label="제작 요청함">
      <h2>제작 요청함</h2>
      <p>
        선택한 카드·영상 기획을 제작 모듈에 넘길 한 버전으로 보관합니다. 요청 저장은 AI
        생성·렌더·예약·게시 실행이 아닙니다. 제작 모듈 연결 후 결과를 따로 검수합니다.
      </p>
      {owner && (
        <button
          disabled={busy || blocked || !selected}
          onClick={() => {
            if (selected)
              setConfirmation({
                action: 'enqueue',
                id: selected.id,
                version: selected.version,
                title: selected.plan.title,
              });
          }}
        >
          선택한 기획을 제작 요청함에 저장
        </button>
      )}
      <button
        disabled={busy}
        onClick={() =>
          reload()
            .then(() => {
              if (mounted.current)
                setMessage('요청 상태를 새로고침했습니다. 현재 기획 입력은 유지합니다.');
            })
            .catch(e => {
              if (mounted.current) setMessage(e.message);
            })
        }
      >
        제작 요청함 새로고침
      </button>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {confirmation && (
        <div className="notice" role="region" aria-label="제작 요청 확인">
          <h3>
            {confirmation.action === 'enqueue' ? '제작 요청 조건 확인' : '제작 요청 취소 확인'}
          </h3>
          <p>
            {confirmation.title} · {confirmation.action === 'enqueue' ? '기획' : '요청'} v
            {confirmation.version}
          </p>
          <p>
            {confirmation.action === 'enqueue'
              ? '저장한 기획·브리프·브랜드 규칙과 선택 출처만 보관합니다. 현재 브랜드의 편집 권한이 있는 제작자도 이 자료를 볼 수 있습니다. 비용이 드는 생성이나 게시 권한을 부여하지 않습니다.'
              : '제작자에게 전달할 요청만 취소합니다. 기존 기획과 결과는 유지하며 공급사 호출 취소나 환불을 뜻하지 않습니다.'}
          </p>
          <button disabled={busy} onClick={submit}>
            {confirmation.action === 'enqueue' ? '확인 후 요청 저장' : '확인 후 요청 취소'}
          </button>
          <button disabled={busy} onClick={() => setConfirmation(null)}>
            돌아가기
          </button>
        </div>
      )}
      {!requests.length && (
        <div className="ui-empty">
          <p className="ui-empty-title">아직 넘긴 기획이 없어요</p>
          <p>기획을 검토·선택한 뒤 제작으로 넘길 수 있어요.</p>
        </div>
      )}
      <p className="muted">최근 요청 최대 100개 · 현재 조건은 새로고침 시 확인합니다.</p>
      {requests.map(r => (
        <article className="bubble" key={r.id}>
          <h3>{r.packet.campaign.plan.title}</h3>
          <p>
            {r.packet.campaign.plan.format === 'carousel' ? '카드뉴스' : '숏폼 영상'} · 기획 v
            {r.packet.campaign.version} · 요청 v{r.version} ·{' '}
            {r.result
              ? '콘텐츠 초안 저장됨'
              : r.status === 'cancelled'
                ? '취소'
                : r.current
                  ? '제작 연결 대기'
                  : '조건 변경 · 재검토 필요'}
          </p>
          {r.result ? (
            <div aria-label="저장된 제작 초안">
              <p>
                초안 제출 {r.result.createdAt} · 최초 저장 {r.result.projects.length}묶음. 렌더
                파일·사실 확인·승인·게시 완료는 별도 검수합니다.
              </p>
              <ol>
                {r.result.projects.map((p, i) => (
                  <li key={p.id}>
                    묶음 {i + 1} · 최초 저장 v{p.savedVersion} ·{' '}
                    {p.currentVersion === null ? (
                      '현재 브랜드에서 찾을 수 없음'
                    ) : (
                      <>
                        현재 v{p.currentVersion} ·{' '}
                        {p.workStatus === 'ready'
                          ? '작업자 검토 완료'
                          : p.workStatus === 'review'
                            ? '검토 필요'
                            : '작성 중'}{' '}
                        ·{' '}
                        <a href={studioLink({ clientId, projectId: p.id })}>
                          묶음 {i + 1} 현재 초안 열기
                        </a>
                      </>
                    )}
                    {p.currentVersion !== null && (
                      <SavedContentExport
                        key={actorId + ':' + clientId + ':' + p.id + ':' + p.currentVersion}
                        actorId={actorId}
                        clientId={clientId}
                        projectId={p.id}
                        version={p.currentVersion}
                        blocked={blocked || busy}
                      />
                    )}
                  </li>
                ))}
              </ol>
              <p>
                열기는 현재 저장본을 표시합니다. 삭제·이동된 작업을 재생성하지 않습니다.{' '}
                {r.status === 'cancelled'
                  ? '요청은 이후 취소됐으며 저장된 초안은 유지합니다.'
                  : !r.current
                    ? '요청 이후 조건이 바뀌었습니다. 당시 자료와 현재 초안을 구분해 검토하세요.'
                    : '요청 당시 자료는 아래에서 확인할 수 있습니다.'}
              </p>
            </div>
          ) : (
            <p>{r.reason}</p>
          )}
          <details>
            <summary>요청 당시 자료·구성 확인</summary>
            <p>
              브리프 v{r.packet.brief.version} · 브랜드 규칙 v{r.packet.brandRules.version} ·{' '}
              {r.createdAt}
            </p>
            <p>{r.packet.campaign.plan.readerQuestion}</p>
            <p className="whitespace-pre-wrap">{r.packet.campaign.plan.outline}</p>
            {r.packet.brief.knowledge.map(k => (
              <p key={k.id}>
                {k.title} · {k.text}
              </p>
            ))}
          </details>
          <a href={'/api/cora/production-requests?' + query(r.id) + '&download=1'}>
            고정된 제작 요청 JSON 받기
          </a>
          {owner && !r.result && r.status === 'waiting' && (
            <button
              disabled={busy}
              onClick={() =>
                setConfirmation({
                  action: 'cancel',
                  id: r.id,
                  version: r.version,
                  title: r.packet.campaign.plan.title,
                })
              }
            >
              요청 취소
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
