// 작업 17 약관·방침 화면 틀. 조항 내용은 교수님 확정 전 초안이며, 판(버전)을 화면에 적는다.
import React from 'react';
import {LEGAL_VERSION} from '@/lib/cora/consent';
const page={maxWidth:820,margin:'0 auto',padding:'36px 22px',font:'16px/1.8 system-ui,sans-serif',color:'#18382c'} as const;
export function LegalPage({title,sections}:{title:string;sections:{heading:string;body:string}[]}){
 return <main style={page}>
  <p><a href="/studio">← Cora로 돌아가기</a></p>
  <h1>{title}</h1>
  <p style={{padding:'10px 14px',borderRadius:12,background:'#fff8e7'}}>판 {LEGAL_VERSION} · 초안입니다. 조항 내용은 교수님이 확정한 뒤 바뀝니다. 판이 바뀌면 다시 동의를 받습니다.</p>
  {sections.map((s,i)=><section key={i}><h2>{i+1}. {s.heading}</h2><p>{s.body}</p></section>)}
  <p><a href="/terms">이용약관</a> · <a href="/privacy">개인정보처리방침</a></p>
 </main>;
}
