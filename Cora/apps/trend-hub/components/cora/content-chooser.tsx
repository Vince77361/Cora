'use client';
// 만들기 첫 화면의 갈림길: 카드뉴스·영상·주간 묶음 중 무엇을 만들지 고른다. 고른 브랜드를 그대로 넘긴다.
import React from 'react';
import {contentChoices} from '@/lib/cora/navigation-model';

export function ContentChooser({clientId}:{clientId:string}){
 return <section className="content-chooser" aria-label="무엇을 만들까요">
  <h2>무엇을 만들까요?</h2>
  <div className="content-choices">{contentChoices(clientId).map(c=><a key={c.id} href={c.href} className="content-choice"><span aria-hidden="true">{c.icon}</span><b>{c.label}</b><small>{c.hint}</small></a>)}</div>
 </section>;
}
