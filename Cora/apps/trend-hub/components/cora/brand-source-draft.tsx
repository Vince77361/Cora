'use client';
import { Note } from './note';
import { useEffect, useState } from 'react';
import type { AccessibleClient } from '@/lib/cora/clients';
import {
  brandFields,
  validateManualMemory,
  type ManualMemory,
  type BrandField,
} from '@/lib/cora/brand-review-model';
type Source = { id: string; title: string; text: string; url: string };
const blank: ManualMemory = { sourceId: '', field: 'voice', quote: '', value: '' };
export function BrandSourceDraft({
  actorId,
  client,
  sources,
  disabled,
  onSave,
}: {
  actorId: string;
  client: AccessibleClient;
  sources: Source[];
  disabled: boolean;
  onSave: (v: ManualMemory) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ManualMemory>(blank),
    [ready, setReady] = useState(false),
    [cacheError, setCacheError] = useState(false);
  const key = `cora-brand-source:${actorId}:${client.id}`,
    source = sources.find(x => x.id === draft.sourceId);
  useEffect(() => {
    setReady(false);
    setDraft(blank);
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) setDraft(validateManualMemory(JSON.parse(raw), 'profile'));
      setCacheError(false);
    } catch {
      setCacheError(true);
    }
    setReady(true);
  }, [key]);
  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(draft));
      setCacheError(false);
    } catch {
      setCacheError(true);
    }
  }, [key, ready, draft]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (cacheError && (draft.quote || draft.value)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [cacheError, draft]);
  const valid =
    !!source &&
    draft.quote.trim().length >= 5 &&
    source.text.includes(draft.quote) &&
    !!draft.value.trim() &&
    (draft.field !== 'accent' || /^#[a-f0-9]{6}$/i.test(draft.value.trim()));
  return (
    <details className="action-disclosure">
      <summary>직접 쓰기: 올린 자료를 보며 브랜드 규칙 적기 (AI 안 씀)</summary>
      <p>
        자료에서 근거가 되는 문장을 그대로 복사하고, 브랜드 규칙으로 남길 글을 적으세요. 저장하면
        아래 제안 목록에 들어가고, 거기서 '넣기'를 눌러야 규칙이 바뀌어요.
      </p>
      {cacheError && (
        <p role="status" className="notice">
          자료 기반 후보 입력을 이 탭에 보관하지 못했습니다. 원문 인용과 규칙을 따로 복사하세요.
        </p>
      )}
      {!sources.length && <p>먼저 운영 방향 화면에서 브랜드 자료를 올리고 선택해 주세요.</p>}
      <fieldset disabled={!ready || disabled}>
        <label>
          볼 자료
          <select
            aria-label="브랜드 후보의 자료 원문"
            value={draft.sourceId}
            onChange={e => setDraft({ ...draft, sourceId: e.target.value })}
          >
            <option value="">자료를 선택하세요</option>
            {sources.map(x => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
        </label>
        {source ? (
          <blockquote style={{ whiteSpace: 'pre-wrap' }}>{source.text}</blockquote>
        ) : (
          draft.sourceId && (
            <p role="status">이전에 고른 자료가 현재 선택 목록에 없습니다. 입력은 보존했습니다.</p>
          )
        )}
        <label>
          바꿀 브랜드 항목
          <select
            aria-label="자료에서 정리할 브랜드 항목"
            value={draft.field}
            onChange={e => setDraft({ ...draft, field: e.target.value as BrandField })}
          >
            {Object.entries(brandFields).map(([field, v]) => (
              <option key={field} value={field}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <p>현재 규칙: {client[draft.field] || '입력 없음'}</p>
        <label>
          근거 문장(자료에서 그대로 복사)
          <textarea
            aria-label="자료 기반 브랜드 원문 인용"
            maxLength={700}
            value={draft.quote}
            onChange={e => setDraft({ ...draft, quote: e.target.value })}
          />
        </label>
        {source && draft.quote && !source.text.includes(draft.quote) && (
          <p role="status">자료에 똑같이 있는 문장을 복사해 넣어 주세요.</p>
        )}
        <label>
          규칙으로 남길 글
          <textarea
            aria-label="자료 기반 브랜드 후보 값"
            maxLength={brandFields[draft.field].max}
            value={draft.value}
            onChange={e => setDraft({ ...draft, value: e.target.value })}
          />
        </label>
        <p>
          규칙에 넣으면 이 항목이 이 글로 통째로 바뀌어요. 남길 내용도 함께 적고, 색은 #RRGGBB(예:
          #205B4A)로 적어 주세요.
        </p>
        <button disabled={!valid} onClick={() => void onSave(draft)}>
          직접 쓴 규칙을 제안으로 저장
        </button>
      </fieldset>
      <Note>
        <p>
          이 입력은 같은 브라우저 탭의 임시 사본입니다. 저장한 후보는 서버의 제안 이력에서
          확인하세요. 저장 실패 시 입력을 유지하며 자동 재전송하지 않습니다.
        </p>
      </Note>
    </details>
  );
}
