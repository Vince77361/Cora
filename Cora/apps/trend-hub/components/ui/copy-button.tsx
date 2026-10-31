'use client';
// D72 복사 단추: 누르면 글을 클립보드에 넣고 2초 동안 '복사됨'을 보여 준다.
import React, { useState } from 'react';
export function CopyButton({
  text,
  label = '복사',
  className,
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      aria-live="polite"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          window.prompt('아래 글을 복사해 주세요.', text);
        }
      }}
    >
      {done ? '복사됨' : label}
    </button>
  );
}
/** 카드 구성표: '1. 제목\n본문' 묶음을 빈 줄로 잇는다. */
export const outlineText = (slides: { headline: string; body: string }[]) =>
  slides.map((s, i) => `${i + 1}. ${s.headline}${s.body ? '\n' + s.body : ''}`).join('\n\n');
