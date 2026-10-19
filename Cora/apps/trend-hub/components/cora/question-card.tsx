'use client';
// D26·D27 질문 카드: 결정이 필요할 때 입력창 대신 선택지(추천 표시·확인 안 된 점)·자유 입력·건너뛰기를 보여 준다.
// 질문이 여러 개면 쪽 번호(1/2)로 넘기고 마지막 쪽에서 한 번만 보낸다. 고르기 전에는 계속 단추가 꺼져 있다.
import React,{useState} from 'react';

export interface QuestionOption {value:string;label:string;recommended?:boolean;
 /** 아직 확인하지 않은 점(예: '원문 인용 없음'). 선택지 아래 작게 적는다. */
 unverified?:string[];hint?:string}
export interface QuestionPage {question:string;options:QuestionOption[];freeText?:{label:string;placeholder?:string;max?:number}}
export interface QuestionAnswer {value:string;text:string}

/** 여러 쪽의 답을 말풍선 하나의 글로 합친다: '선택 · 이유'를 쪽마다 줄로. */
export function answerBubble(pages:QuestionPage[],answers:QuestionAnswer[]){
 return answers.map((a,i)=>{const o=pages[i]?.options.find(x=>x.value===a.value);return [o?.label??a.value,a.text.trim()].filter(Boolean).join(' · ');}).join('\n');
}

export function QuestionCard({pages,submitLabel,disabled,onSubmit,onSkip,skipLabel='나중에 정하기'}:{pages:QuestionPage[];submitLabel:string;disabled?:boolean;
 onSubmit:(answers:QuestionAnswer[],bubble:string)=>void;onSkip?:()=>void;skipLabel?:string}){
 const [page,setPage]=useState(0),[answers,setAnswers]=useState<QuestionAnswer[]>(()=>pages.map(()=>({value:'',text:''})));
 const p=pages[page],a=answers[page]??{value:'',text:''},last=page===pages.length-1;
 const set=(next:Partial<QuestionAnswer>)=>setAnswers(list=>list.map((x,i)=>i===page?{...x,...next}:x));
 return <div className="question-card" role="group" aria-label="질문 카드">
  <div className="question-card-head"><b>{p.question}</b>{pages.length>1&&<span className="question-card-page" aria-label={`질문 ${page+1}/${pages.length}`}>{page+1}/{pages.length}</span>}</div>
  <div className="question-card-options" role="radiogroup" aria-label={p.question}>
   {p.options.map(o=><button key={o.value} type="button" role="radio" aria-checked={a.value===o.value} disabled={disabled} onClick={()=>set({value:o.value})}>
    <span>{o.label}{o.recommended&&<em className="question-card-rec">추천</em>}</span>
    {o.hint&&<small>{o.hint}</small>}
    {o.unverified?.length?<small className="question-card-unverified">확인 안 됨: {o.unverified.join(', ')}</small>:null}
   </button>)}
  </div>
  {p.freeText&&<label className="question-card-free">{p.freeText.label}<textarea rows={2} maxLength={p.freeText.max??1000} value={a.text} placeholder={p.freeText.placeholder} disabled={disabled} onChange={e=>set({text:e.target.value})}/></label>}
  <div className="row">
   {page>0&&<button type="button" disabled={disabled} onClick={()=>setPage(page-1)}>이전</button>}
   <button type="button" className="primary" disabled={disabled||!a.value} onClick={()=>{if(!last){setPage(page+1);return;}onSubmit(answers,answerBubble(pages,answers));}}>{last?submitLabel:'다음'}</button>
   {onSkip&&<button type="button" disabled={disabled} onClick={onSkip}>{skipLabel}</button>}
  </div>
  {!a.value&&<p className="muted">선택지를 고르면 {last?submitLabel:'다음'} 단추가 켜져요.</p>}
 </div>;
}
