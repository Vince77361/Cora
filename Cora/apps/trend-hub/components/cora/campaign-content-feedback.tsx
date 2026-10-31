'use client';
import { useEffect, useRef, useState } from 'react';
import type {
  CampaignContentFeedback,
  ContentFeedbackRef,
} from '@/lib/cora/campaign-content-feedback';
const targets: Record<string, string> = {
  headline: '제목',
  first: '첫 장',
  body: '본문',
  caption: '캡션',
};
/** D83: 처음 확인할 때 최근 의견 5개를 고른 상태로 둔다(하나씩 뺄 수 있다). */
export const defaultFeedbackSelection = (entries: { id: string; hash: string }[]) =>
  entries.slice(0, 5).map(v => ({ id: v.id, hash: v.hash }));
export function CampaignContentFeedbackPicker({
  actorId,
  clientId,
  disabled,
  selected,
  onChange,
}: {
  actorId: string;
  clientId: string;
  disabled: boolean;
  selected: ContentFeedbackRef[];
  onChange: (v: ContentFeedbackRef[]) => void;
}) {
  const [state, setState] = useState<CampaignContentFeedback | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const seq = useRef(0);
  useEffect(
    () => () => {
      seq.current++;
    },
    [actorId, clientId]
  );
  async function read() {
    const n = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await fetch(
          '/api/cora/campaign-content-feedback?' + new URLSearchParams({ actorId, clientId }),
          { cache: 'no-store' }
        ),
        v = await r.json();
      if (!r.ok) throw new Error(v.error ?? '조회 실패');
      if (n === seq.current && v.clientId === clientId) {
        setState(v);
        if (!selected.length) onChange(defaultFeedbackSelection(v.entries));
      }
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : '조회 실패');
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }
  return (
    <fieldset disabled={disabled || busy}>
      <legend>지난 콘텐츠 피드백 · 이번 제안에만 참고</legend>
      <p>
        저장한 수정 의견을 확인하면 최근 5개가 골라져요. 칩의 ✕로 하나씩 뺄 수 있어요. 선택하지 않은
        의견은 전달하지 않습니다. 브랜드 공통 규칙이나 사실 자료로 바꾸지 않습니다.
      </p>
      <button type="button" onClick={read}>
        저장된 콘텐츠 피드백 확인
      </button>
      {selected.length > 0 && (
        <button type="button" onClick={() => onChange([])}>
          콘텐츠 피드백 선택 비우기 ({selected.length})
        </button>
      )}
      {selected.length > 0 && (
        <div className="feedback-chips" aria-label="이번 제안에 반영할 의견">
          {selected.map(ref => {
            const v = state?.entries.find(e => e.id === ref.id);
            return (
              <span key={ref.id} className="feedback-chip">
                {v ? `${v.title} · ${targets[v.target]}` : '선택한 의견'}
                <button
                  type="button"
                  aria-label={`의견 빼기 ${v?.title ?? ''}`}
                  onClick={() => onChange(selected.filter(x => x.id !== ref.id))}
                >
                  ✕
                </button>
              </span>
            );
          })}
        </div>
      )}
      {error && <p role="status">{error} 선택은 유지합니다. 다시 확인하거나 선택을 비워 주세요.</p>}
      {state && (
        <>
          <p className="muted">
            {state.total === null
              ? '기록 모듈이 없습니다.'
              : `현재 브랜드의 유효 콘텐츠 피드백 ${state.total}개 중 최근 ${state.entries.length}개 표시.`}{' '}
            과거 기록의 당시 버전은 추정하지 않습니다. 현재 편집본과 의견 기준을 구분해 확인하세요.
          </p>
          {state.entries.map(v => (
            <div className="bubble" key={v.id}>
              <label className="row">
                <input
                  style={{ width: 'auto' }}
                  type="checkbox"
                  aria-label={'콘텐츠 피드백 선택 ' + v.title + ' ' + v.target}
                  checked={selected.some(ref => ref.id === v.id)}
                  disabled={!selected.some(ref => ref.id === v.id) && selected.length >= 5}
                  onChange={e =>
                    onChange(
                      e.target.checked
                        ? [...selected, { id: v.id, hash: v.hash }]
                        : selected.filter(ref => ref.id !== v.id)
                    )
                  }
                />
                <span>
                  {v.title} ·{' '}
                  {v.recordedVersion === null
                    ? '당시 버전 기록 없음'
                    : `의견 기준 v${v.recordedVersion}`}{' '}
                  · 현재 v{v.currentVersion} · {targets[v.target]}
                </span>
              </label>
              <p className="whitespace-pre-wrap">{v.note}</p>
              <small>{v.createdAt}</small>
              <p>
                <a href={'/studio?' + new URLSearchParams({ clientId, projectId: v.projectId })}>
                  현재 콘텐츠 열기 →
                </a>
              </p>
            </div>
          ))}
          {selected.some(
            ref => !state.entries.some(v => v.id === ref.id && v.hash === ref.hash)
          ) && (
            <p className="notice">
              선택한 피드백이 최신 표시 범위에서 확인되지 않습니다. 선택을 비우고 다시 확인하세요.
              서버는 내용·현재 버전·접근 조건이 달라지면 요청을 차단합니다.
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
