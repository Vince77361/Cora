'use client';
import React from 'react';
/** 보낼 때 드는 사용량: 대화 한 번 = 하루 AI 호출 1회. */
export const CHAT_TEMPLATE_COST = '보내면 AI 1회';
/** Local question starters. Choosing one only fills the unsent message (D29: 카드는 채우기만, 실행은 사람이 '대화 보내기'). 카드에 한 줄 설명과 예상 사용량을 적는다. */
export const CHAT_PROMPT_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'direction',
    title: '운영 방향 정리',
    desc: '정하지 않은 운영 방향을 질문으로 짚어 줘요',
    message:
      '누구에게 어떤 도움을 주는 계정을 만들지 함께 정리하고 싶어요. 현재 운영 입력에서 아직 정하지 않은 부분을 질문해 주세요.',
  }),
  Object.freeze({
    id: 'production',
    title: '제작 여건 점검',
    desc: '자료와 제작 조건부터 확인해요',
    message:
      '현재 제작 여건에 맞는 콘텐츠 방향을 정하고 싶어요. 아직 확인하지 않은 자료와 제작 조건을 먼저 질문해 주세요.',
  }),
  Object.freeze({
    id: 'kpi',
    title: '확인할 지표 정하기',
    desc: '목적에 맞는 지표를 고르게 도와요',
    message:
      '어떤 지표를 확인할지 아직 정하지 못했어요. 현재 목적에 맞는 지표를 고르기 위해 먼저 확인할 질문을 알려 주세요.',
  }),
]);
type Props = { input: string; disabled: boolean; onSelect: (message: string) => void };
export function ChatPromptTemplates({ input, disabled, onSelect }: Props) {
  const unavailable = disabled || input.length !== 0;
  return (
    <div aria-label="대화 빠른 질문">
      <p>빠른 질문을 고르면 입력칸만 채워집니다. 내용을 수정하고 ‘대화 보내기’를 눌러 주세요.</p>
      <div className="row">
        {CHAT_PROMPT_TEMPLATES.map(t => (
          <button
            key={t.id}
            type="button"
            style={{ minHeight: 44, display: 'grid', gap: 2, textAlign: 'left' }}
            disabled={unavailable}
            onClick={() => {
              if (!unavailable) onSelect(t.message);
            }}
          >
            <b>{t.title}</b>
            <small>
              {t.desc} · {CHAT_TEMPLATE_COST}
            </small>
          </button>
        ))}
      </div>
      {input.length !== 0 && (
        <p className="muted">
          작성 중인 내용을 보호합니다. 다른 빠른 질문을 사용하려면 입력칸을 직접 비워 주세요.
        </p>
      )}
    </div>
  );
}
