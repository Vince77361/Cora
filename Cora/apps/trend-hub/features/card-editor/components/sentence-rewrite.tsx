'use client';
// D56·D61 문장 다시 쓰기 패널: 고른 문장 → 실행 중(경과 n초) → 전후 비교 → 바꾸기·아래에 추가·다시 만들기·취소. 실패하면 같은 패널에 오류와 다시 시도.
import React, { useEffect, useState } from 'react';
import type { Draft } from '@/features/card-editor/utils/model';
import { sentenceAt, applySentence } from '@/features/card-editor/utils/sentence-rewrite';
import { toErrorMessage } from '@/lib/http/errors';

export function SentenceRewrite({
  draft,
  slide,
  field,
  range,
  instructions,
  onApply,
  onClose,
}: {
  draft: Draft;
  slide: number;
  field: 'headline' | 'body';
  range: { start: number; end: number };
  instructions: string;
  onApply: (d: Draft) => void;
  onClose: () => void;
}) {
  const text = draft.slides[slide][field],
    target = sentenceAt(text, range.start, range.end);
  const [state, setState] = useState<
      | { kind: 'idle' }
      | { kind: 'running'; since: number }
      | { kind: 'done'; suggestion: string }
      | { kind: 'error'; message: string }
    >({ kind: 'idle' }),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (state.kind !== 'running') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [state.kind]);
  async function ask() {
    setState({ kind: 'running', since: Date.now() });
    setNow(Date.now());
    try {
      const r = await fetch('/api/cora/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'sentence',
          draft,
          slide,
          field,
          sentence: target.sentence,
          instructions,
        }),
      });
      const v = await r.json();
      if (!r.ok) throw new Error(toErrorMessage(v, '다시 쓰지 못했습니다.'));
      setState({ kind: 'done', suggestion: v.suggestion });
    } catch (e) {
      setState({ kind: 'error', message: (e as Error).message });
    }
  }
  const apply = (mode: 'replace' | 'append', suggestion: string) => {
    onApply({
      ...draft,
      slides: draft.slides.map((s, i) =>
        i === slide
          ? { ...s, [field]: applySentence(text, target.start, target.end, suggestion, mode) }
          : s
      ),
    });
    onClose();
  };
  if (!target.sentence) return null;
  return (
    <div className="sentence-rewrite" role="region" aria-label="이 문장만 다시 쓰기">
      <div className="sentence-rewrite-head">
        <b>이 문장만 다시 쓰기</b>
        <button type="button" aria-label="닫기" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="sentence-before">{target.sentence}</p>
      {state.kind === 'idle' && (
        <button type="button" className="primary" onClick={() => void ask()}>
          제안 받기 · AI 1회
        </button>
      )}
      {state.kind === 'running' && (
        <p role="status">다시 쓰는 중 · 경과 {Math.floor((now - state.since) / 1000)}초</p>
      )}
      {state.kind === 'error' && (
        <>
          <p role="alert" className="sentence-error">
            {state.message}
          </p>
          <button type="button" onClick={() => void ask()}>
            다시 시도
          </button>
        </>
      )}
      {state.kind === 'done' && (
        <>
          <p className="sentence-after">{state.suggestion}</p>
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => apply('replace', state.suggestion)}
            >
              바꾸기
            </button>
            <button type="button" onClick={() => apply('append', state.suggestion)}>
              아래에 추가
            </button>
            <button type="button" onClick={() => void ask()}>
              다시 만들기
            </button>
            <button type="button" onClick={onClose}>
              취소
            </button>
          </div>
        </>
      )}
    </div>
  );
}
