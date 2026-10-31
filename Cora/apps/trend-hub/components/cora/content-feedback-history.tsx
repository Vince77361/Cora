'use client';
import { useEffect, useRef, useState } from 'react';
import type { ContentFeedbackHistory } from '@/lib/cora/content-feedback-history';
const labels: Record<string, string> = {
  headline: '첫 카드 제목',
  first: '첫 카드',
  body: '본문',
  caption: '캡션',
};
export function ContentFeedbackHistoryPanel({
  projectId,
  clientId,
  disabled,
  request,
}: {
  projectId: string;
  clientId: string;
  disabled: boolean;
  request: <T>(url: string, data?: Record<string, unknown>) => Promise<T>;
}) {
  const [state, setState] = useState<ContentFeedbackHistory | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const seq = useRef(0);
  useEffect(
    () => () => {
      seq.current++;
    },
    [clientId, projectId]
  );
  const url = '/api/cora/content-feedback-history?' + new URLSearchParams({ clientId, projectId });
  async function read() {
    const n = ++seq.current;
    setBusy(true);
    setMessage('');
    try {
      const v = await request<ContentFeedbackHistory>(url);
      if (n === seq.current && v.projectId === projectId) setState(v);
    } catch (e) {
      if (n === seq.current) setMessage(e instanceof Error ? e.message : '조회 실패');
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }
  async function deactivate(entry: ContentFeedbackHistory['entries'][number]) {
    const n = ++seq.current;
    setBusy(true);
    setMessage('');
    let saved = false;
    try {
      await request('/api/cora/content-feedback-history', {
        action: 'deactivate',
        clientId,
        projectId,
        memoryId: entry.id,
        hash: entry.hash,
      });
      saved = true;
      const v = await request<ContentFeedbackHistory>(url);
      if (n === seq.current) {
        setState(v);
        setMessage('의견을 해제했습니다. 원문과 당시 버전 기록은 이력에 남습니다.');
      }
    } catch (e) {
      if (n === seq.current)
        setMessage(
          (saved
            ? '해제는 저장됐지만 이력을 읽지 못했습니다. '
            : '응답을 확인하지 못했다면 이력을 먼저 조회하세요. 자동으로 다시 해제하지 않습니다. ') +
            (e instanceof Error ? e.message : '요청 실패')
        );
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }
  return (
    <details className="mt-6 rounded-lg border p-3">
      <summary>이번 콘텐츠 피드백 이력</summary>
      <p className="my-3 text-sm">
        새 의견은 보고 있던 콘텐츠 버전을 기록합니다. 해제한 의견도 남으며 다음 수정·기획 선택
        대상에서 제외합니다. 과거 기록의 버전을 추정하지 않습니다.
      </p>
      <button type="button" disabled={disabled || busy} onClick={read}>
        이 콘텐츠 피드백 확인
      </button>
      <p role="status" className="my-2 text-sm">
        {busy ? '피드백 이력을 처리하고 있습니다.' : message}
      </p>
      {state && (
        <>
          <p className="text-sm">
            {state.total === null
              ? '기록 모듈이 없습니다.'
              : `전체 ${state.total}개 · 적용 중 ${state.active}개 · 최근 ${state.entries.length}개 표시`}{' '}
            · 현재 콘텐츠 v{state.currentVersion}
          </p>
          {state.entries.map((v, i) => (
            <div className="mt-3 rounded-lg border p-3" key={v.id}>
              <p>
                <b>
                  {labels[v.target] ?? v.target} · {v.active ? '적용 중' : '해제됨'}
                </b>
              </p>
              <p className="text-sm">
                {v.recordedVersion === null
                  ? '당시 버전 기록 없음'
                  : `의견 기준 v${v.recordedVersion}`}
                {v.resultVersion !== null ? ` → AI 수정 저장 v${v.resultVersion}` : ''} · 현재 v
                {v.currentVersion}
              </p>
              <p className="my-2 whitespace-pre-wrap">{v.note}</p>
              <small>
                {v.createdAt}
                {v.removedAt ? ' · 해제 ' + v.removedAt : ''}
              </small>
              {v.canDeactivate && (
                <p className="mt-2">
                  <button
                    type="button"
                    aria-label={'피드백 ' + (i + 1) + ' 해제'}
                    disabled={disabled || busy}
                    onClick={() => deactivate(v)}
                  >
                    이 의견 해제
                  </button>
                </p>
              )}
            </div>
          ))}
        </>
      )}
    </details>
  );
}
