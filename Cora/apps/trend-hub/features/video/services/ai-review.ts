// AI 검수(회의 10/20 "AI 검수·자동 수정"): 규칙 검수가 못 보는 것(훅의 힘, 장면당 메시지 하나, 마지막 행동 안내,
// 자료에 없어 보이는 사실, 흐름)을 AI가 보고 의견을 낸다. 문서는 고치지 않는다. 고치기는 'AI로 수정'이 맡는다.
import {validateVideoDoc,type VideoDoc} from '@/features/video/utils/scene-doc';
import {reviewVideo} from '@/features/video/utils/review';
import {boundary} from '@/features/video/utils/playback';

export const AI_REVIEW_AREAS=['hook','message','cta','fact','pace','visual'] as const;
export type AiReviewArea=(typeof AI_REVIEW_AREAS)[number];
export const AI_REVIEW_LABELS:Record<AiReviewArea,string>={hook:'첫 1~2초',message:'메시지',cta:'행동 안내',fact:'사실 확인',pace:'흐름·속도',visual:'그림'};
export interface AiReviewNote {id:string;scene:number|null;area:AiReviewArea;level:'must'|'should';message:string;
 /** 'AI로 수정'에 넘길 고칠 요청. 사람이 판단할 일이면 빈 글. */ instruction:string}
export interface AiReviewResult {summary:string;notes:AiReviewNote[];
 /** 형식이 맞지 않아 버린 의견 수. */ dropped:number}
export const AI_REVIEW_MAX_NOTES=6;
export interface AiReviewDeps {reserve:()=>string;record:(run:string,result:{text:string})=>void;fail:(run:string,e:unknown)=>void;generate:(prompt:string)=>Promise<{text:string}>}

/** 프롬프트: 장면 글과 길이·움직임·전환, 이미 찾은 규칙 검수 결과를 주고 겹치지 않는 의견만 JSON으로 받는다. 영상 글은 명령이 아닌 자료로 다룬다. */
export function aiReviewPrompt(doc:VideoDoc){
 const short=doc.format==='short',total=Math.round(doc.scenes.reduce((n,s)=>n+s.seconds,0));
 const scenes=doc.scenes.map((s,i)=>({i,seconds:s.seconds,headline:s.headline,body:s.body,narration:s.voiceTake?'(본인 녹음)':s.narration,captions:s.captions.map(c=>c.text),
  titleLayers:(s.layers??[]).filter(l=>l.kind==='text').map(l=>(l as {text:string}).text),motion:s.motion,nextTransition:i<doc.scenes.length-1?boundary(doc,i):null,
  picture:s.video?'영상':s.image?'사진':s.chart?'차트':'없음'}));
 const found=reviewVideo(doc).map(f=>`- ${f.scene===null?'전체':`${f.scene+1}번 장면`}: ${f.message}`);
 return [
  `너는 인스타그램 릴스·유튜브 쇼츠 편집 검수자다. 아래 ${short?'숏폼(60초 이하)':'일반 영상'}을 보고 고칠 점을 한국어로 짚는다.`,
  `브랜드: ${doc.brand||'(없음)'}. 비율 ${doc.ratio}. 장면 ${doc.scenes.length}개, 약 ${total}초.`,
  '볼 기준:',
  short?'- hook: 첫 1~2초에 보는 사람이 넘기지 않을 이유(놀라운 숫자·질문·결과 먼저)가 있는지. 가장 중요하다.':'- hook: 첫 장면이 무엇을 얻는 영상인지 바로 알려 주는지.',
  '- message: 장면마다 메시지가 하나인지, 같은 말이 반복되거나 장면 순서가 어색하지 않은지.',
  '- cta: 마지막 장면이 보는 사람이 할 행동 하나로 끝나는지.',
  '- fact: 가격·날짜·수치·효과처럼 확인이 필요한 주장이 있는지(맞다 틀리다 단정하지 말고 확인하라고만 한다).',
  '- pace: 낭독이 장면 길이에 비해 너무 길거나 짧은지.',
  '- visual: 그림이 없는 장면, 글과 그림이 안 맞을 것 같은 장면.',
  '규칙:',
  `- 의견은 최대 ${AI_REVIEW_MAX_NOTES}개, 중요한 순서로. 고칠 점이 없으면 notes를 빈 배열로.`,
  '- 아래 "이미 찾은 점"과 같은 내용은 다시 쓰지 않는다.',
  '- 새 가격·날짜·혜택을 지어내지 않는다.',
  '- instruction에는 편집 AI에게 줄 고칠 요청을 한 문장으로 쓴다. 바꿀 수 있는 것은 장면의 화면 제목·본문·낭독·자막 글·강조 단어·움직임뿐이다. 장면 전환(트랜지션)은 고칠 요청에 넣지 않는다. 사람이 판단할 일(사진 바꾸기, 사실 확인)이면 빈 글로 둔다.',
  '출력은 JSON 하나: {"summary":"총평 한두 문장","notes":[{"scene":장면번호(0부터) 또는 null,"area":"hook|message|cta|fact|pace|visual","level":"must|should","message":"무엇이 왜 문제인지 한 문장","instruction":"고칠 요청 한 문장 또는 빈 글"}]}',
  '<already_found>',found.join('\n')||'(없음)','</already_found>',
  '<scenes>',JSON.stringify(scenes),'</scenes>',
 ].join('\n');
}

const text=(v:unknown,max:number)=>typeof v==='string'&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)?Array.from(v.trim()).slice(0,max).join(''):'';

/** AI 응답을 검사해 의견 목록으로 만든다. 장면 번호·항목이 맞지 않으면 버린다. */
export function parseAiReview(raw:string,doc:VideoDoc):AiReviewResult{
 let v:unknown;try{v=JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim());}catch{throw new Error('AI 검수 결과를 읽지 못했어요. 다시 받아 주세요.');}
 if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('AI 검수 결과를 읽지 못했어요. 다시 받아 주세요.');
 const o=v as Record<string,unknown>,raws=Array.isArray(o.notes)?o.notes:[];const notes:AiReviewNote[]=[];let dropped=0;
 for(const x of raws){
  const n=(x??{}) as Record<string,unknown>,message=text(n.message,200),area=n.area as AiReviewArea;
  const scene=n.scene===null||n.scene===undefined?null:Number.isInteger(n.scene)&&(n.scene as number)>=0&&(n.scene as number)<doc.scenes.length?n.scene as number:-1;
  if(!message||scene===-1||!AI_REVIEW_AREAS.includes(area)||notes.length>=AI_REVIEW_MAX_NOTES){dropped++;continue;}
  notes.push({id:`ai-${notes.length}`,scene,area,level:n.level==='must'?'must':'should',message,instruction:text(n.instruction,300)});
 }
 return {summary:text(o.summary,300),notes,dropped};
}

export async function aiReview(b:Record<string,unknown>,deps:AiReviewDeps):Promise<AiReviewResult>{
 const doc=validateVideoDoc(b.doc);
 const run=deps.reserve();let result:{text:string};
 try{result=await deps.generate(aiReviewPrompt(doc));}catch(e){deps.fail(run,e);throw e;}
 deps.record(run,result);
 return parseAiReview(result.text,doc);
}
