'use client';
// 만들기 첫 화면의 갈림길: 카드뉴스·영상·주간 묶음 중 무엇을 만들지 고른다. 고른 브랜드를 그대로 넘긴다.
import React from 'react';
import { contentChoices } from '@/lib/cora/navigation-model';

// 글자 기호(▤▶▦) 대신 같은 굵기 선 아이콘(10/31). 색은 글자색을 따른다.
function ChoiceIcon({ id }: { id: 'card' | 'video' | 'weekly' }) {
  const p = {
    width: 28,
    height: 28,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (id === 'card')
    return (
      <svg {...p}>
        <rect x="4" y="3" width="13" height="16" rx="2" />
        <path d="M8 21h11a2 2 0 0 0 2-2V8" />
        <path d="M7.5 14h6M7.5 10.5h4" />
      </svg>
    );
  if (id === 'video')
    return (
      <svg {...p}>
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <path d="M10.5 9.5v5l4-2.5z" />
      </svg>
    );
  return (
    <svg {...p}>
      <rect x="3.5" y="4.5" width="17" height="16" rx="2" />
      <path d="M3.5 9h17M8 2.5v4M16 2.5v4M8 13h2M12 13h2M16 13h0M8 16.5h2M12 16.5h2" />
    </svg>
  );
}

export function ContentChooser({ clientId }: { clientId: string }) {
  return (
    <section className="content-chooser" aria-label="무엇을 만들까요">
      <h2>무엇을 만들까요?</h2>
      <div className="content-choices">
        {contentChoices(clientId).map(c => (
          <a key={c.id} href={c.href} className="content-choice">
            <ChoiceIcon id={c.id} />
            <b>{c.label}</b>
            <small>{c.hint}</small>
          </a>
        ))}
      </div>
    </section>
  );
}
