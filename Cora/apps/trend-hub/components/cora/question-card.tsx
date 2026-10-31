'use client';
// D26·D27 질문 카드: 결정이 필요할 때 입력창 대신 선택지(추천 표시·확인 안 된 점)·자유 입력·건너뛰기를 보여 준다.
// 질문이 여러 개면 쪽 번호(1/2)로 넘기고 마지막 쪽에서 한 번만 보낸다. 고르기 전에는 계속 단추가 꺼져 있다.
import React, { useState } from 'react';

export interface QuestionOption {
  value: string;
  label: string;
  recommended?: boolean;
  /** 아직 확인하지 않은 점(예: '원문 인용 없음'). 선택지 아래 작게 적는다. */
  unverified?: string[];
  hint?: string;
  /** 이 선택지를 고르면 자유 입력도 채워야 한다. */ textRequired?: boolean;
  /** 자유 입력에 글이 있으면 고를 수 없다(적은 답을 덮어쓰지 않게). */ emptyTextOnly?: boolean;
}
export interface QuestionPage {
  question: string;
  options: QuestionOption[];
  freeText?: { label: string; placeholder?: string; max?: number };
  /** 질문 아래 설명. */ hint?: string;
  /** 선택지 없는 글 질문에서 비워 두고 넘어가도 되는지. */ optionalText?: boolean;
}
export interface QuestionAnswer {
  value: string;
  text: string;
}

/** 여러 쪽의 답을 말풍선 하나의 글로 합친다: '선택 · 이유'를 쪽마다 줄로. */
export function answerBubble(pages: QuestionPage[], answers: QuestionAnswer[]) {
  return answers
    .map((a, i) => {
      const p = pages[i];
      if (p && !p.options.length) return `${p.question} ${a.text.trim() || '(비워 둠)'}`;
      const o = p?.options.find(x => x.value === a.value);
      return [o?.label ?? a.value, a.text.trim()].filter(Boolean).join(' · ');
    })
    .join('\n');
}

export function QuestionCard({
  pages,
  submitLabel,
  disabled,
  onSubmit,
  onSkip,
  skipLabel = '나중에 정하기',
  initial,
  onChange,
}: {
  pages: QuestionPage[];
  submitLabel: string;
  disabled?: boolean;
  initial?: QuestionAnswer[];
  /** 고칠 때마다 전체 답(저장 전 초안·복구용). */ onChange?: (answers: QuestionAnswer[]) => void;
  onSubmit: (answers: QuestionAnswer[], bubble: string) => void;
  onSkip?: () => void;
  skipLabel?: string;
}) {
  const [page, setPage] = useState(0),
    [answers, setAnswers] = useState<QuestionAnswer[]>(() =>
      pages.map((_, i) => initial?.[i] ?? { value: '', text: '' })
    );
  const p = pages[page],
    a = answers[page] ?? { value: '', text: '' },
    last = page === pages.length - 1;
  const chosen = p.options.find(o => o.value === a.value),
    ready = p.options.length
      ? !!a.value && (!chosen?.textRequired || !!a.text.trim())
      : !!p.optionalText || !!a.text.trim();
  const set = (next: Partial<QuestionAnswer>) => {
    const list = answers.map((x, i) => (i === page ? { ...x, ...next } : x));
    setAnswers(list);
    onChange?.(list);
  };
  return (
    <div className="question-card" role="group" aria-label="질문 카드">
      <div className="question-card-head">
        <b>{p.question}</b>
        {p.hint && <small className="question-card-hint">{p.hint}</small>}
        {pages.length > 1 && (
          <span className="question-card-page" aria-label={`질문 ${page + 1}/${pages.length}`}>
            {page + 1}/{pages.length}
          </span>
        )}
      </div>
      {p.options.length > 0 && (
        <div className="question-card-options" role="radiogroup" aria-label={p.question}>
          {p.options.map(o => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={a.value === o.value}
              disabled={disabled || (!!o.emptyTextOnly && !!a.text.trim())}
              onClick={() => set({ value: o.value })}
            >
              <span>
                {o.label}
                {o.recommended && <em className="question-card-rec">추천</em>}
              </span>
              {o.hint && <small>{o.hint}</small>}
              {o.emptyTextOnly && a.text.trim() && <small>적은 답을 비우면 고를 수 있어요</small>}
              {o.unverified?.length ? (
                <small className="question-card-unverified">
                  확인 안 됨: {o.unverified.join(', ')}
                </small>
              ) : null}
            </button>
          ))}
        </div>
      )}
      {p.freeText && (
        <label className="question-card-free">
          {p.freeText.label}
          <textarea
            rows={2}
            maxLength={p.freeText.max ?? 1000}
            value={a.text}
            placeholder={p.freeText.placeholder}
            disabled={disabled}
            onChange={e => set({ text: e.target.value })}
          />
        </label>
      )}
      <div className="row">
        {page > 0 && (
          <button type="button" disabled={disabled} onClick={() => setPage(page - 1)}>
            이전
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={disabled || !ready}
          onClick={() => {
            if (!last) {
              setPage(page + 1);
              return;
            }
            onSubmit(answers, answerBubble(pages, answers));
          }}
        >
          {last ? submitLabel : '다음'}
        </button>
        {onSkip && (
          <button type="button" disabled={disabled} onClick={onSkip}>
            {skipLabel}
          </button>
        )}
      </div>
      {!ready && (
        <p className="muted">
          {p.options.length
            ? chosen?.textRequired
              ? '답을 적으면'
              : '선택지를 고르면'
            : '답을 적으면'}{' '}
          {last ? submitLabel : '다음'} 단추가 켜져요.
        </p>
      )}
    </div>
  );
}
