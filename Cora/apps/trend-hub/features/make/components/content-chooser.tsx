'use client';
// 만들기 첫 화면의 갈림길: 카드뉴스·영상 중 무엇을 만들지 고른다. 고른 브랜드를 그대로 넘긴다.
import React from 'react';
import { contentChoices } from '@/lib/navigation/navigation-model';

// 고를 것의 모양을 그린 작은 그림(11/1 리디자인): 카드는 겹친 세 장, 영상은 세로 화면.
function ChoiceArt({ id }: { id: 'card' | 'video' }) {
  if (id === 'card')
    return (
      <span className="mk-art" data-kind="card" aria-hidden="true">
        {[0, 1, 2].map(i => (
          <span key={i} className="mk-card">
            <i />
            <i />
          </span>
        ))}
      </span>
    );
  return (
    <span className="mk-art" data-kind="video" aria-hidden="true">
      <span className="mk-phone">
        <i className="mk-play" />
        <i className="mk-sub" />
      </span>
    </span>
  );
}

export function ContentChooser({ clientId }: { clientId: string }) {
  return (
    <section className="mk-choose" aria-label="무엇을 만들까요">
      <h2>무엇을 만들까요?</h2>
      <div className="mk-choices">
        {contentChoices(clientId).map(c => (
          <a key={c.id} href={c.href} className="mk-choice">
            <ChoiceArt id={c.id} />
            <span className="mk-text">
              <b>{c.label}</b>
              <small>{c.hint}</small>
            </span>
            <span className="mk-go">{c.label} 만들기</span>
          </a>
        ))}
      </div>
    </section>
  );
}
