// D27 여섯 질문을 질문 카드 한 장(1/6…6/6)으로: 마지막 쪽에서 한 번만 저장하고, 기록에는 답을 합친 말풍선 하나를 남긴다.
import {questions,type StrategyDraft} from './strategy-model';
import {chooseUndecidedKpi,undecidedKpiAnswer as UNDECIDED_KPI} from './kpi-answer';
import type {QuestionPage,QuestionAnswer} from '@/components/cora/question-card';

export function conceptPages():QuestionPage[]{
 return questions.map(q=>q.key==='kpi'
  ?{question:q.title,hint:q.hint,options:[{value:'write',label:'직접 적기',textRequired:true},{value:'undecided',label:'KPI 미정으로 두기',emptyTextOnly:true,hint:'아직 판단 기준을 모르면 미정으로 두고 나중에 고쳐요. 지표를 임의로 채우지 않아요.'}],freeText:{label:'나의 답변',max:2000}}
  :{question:q.title,hint:q.hint,options:[],optionalText:true,freeText:{label:'나의 답변',max:2000}});
}
/** 저장된 답으로 카드를 미리 채운다. */
export function conceptInitial(d:Pick<StrategyDraft,'answers'>):QuestionAnswer[]{
 return questions.map(q=>q.key==='kpi'?{value:d.answers.kpi.trim()?(d.answers.kpi===UNDECIDED_KPI?'undecided':'write'):'',text:d.answers.kpi===UNDECIDED_KPI?'':d.answers.kpi}:{value:'',text:d.answers[q.key]});
}
/** 카드의 답을 운영 초안에 한 번에 넣는다. KPI 미정은 정해진 문장으로. */
export function applyConceptAnswers(d:StrategyDraft,answers:QuestionAnswer[]):StrategyDraft{
 let next:StrategyDraft={...d,answers:{...d.answers}};
 questions.forEach((q,i)=>{const a=answers[i];if(!a)return;if(q.key==='kpi'&&a.value==='undecided'){if(a.text.trim())throw new Error('KPI 칸에 적은 답이 있어요. 비운 뒤 미정을 골라 주세요.');next=chooseUndecidedKpi({...next,answers:{...next.answers,kpi:''}});return;}next.answers[q.key]=a.text.trim();});
 return next;
}
