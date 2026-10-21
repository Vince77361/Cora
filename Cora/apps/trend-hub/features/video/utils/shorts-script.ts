// AI로 숏폼 만들기(회의 10/20): 교수님 Rita-agent `Cardnews-shorts`의 대본 규칙을 옮겼다.
// 주제·보는 사람·참고 자료 → 위 고정 제목 + 장마다 내레이션(핵심어 *별표*) + 장면 그림 설명 + 사실 확인 표시.
// 브라우저와 서버가 같이 쓰는 순수 함수만 둔다.
import {estimateNarrationSeconds} from '@/lib/cora/video/narration';
import {SHORT_MAX_SECONDS} from './scene-doc';

export interface ShortsScene {narration:string;imagePrompt:string;imagePrompt2:string}
export interface ShortsFact {claim:string;inMaterial:boolean;note:string}
export interface ShortsScript {title:string;visualStyle:string;scenes:ShortsScene[];facts:ShortsFact[];
 /** AI 없이 자료 문장으로 만든 예시 대본(시험·오프라인). */ sample?:boolean}
export interface ShortsRequest {topic:string;audience?:string;material?:string;count:number;previous?:ShortsScript;instruction?:string}

export const SHORTS_MIN_SCENES=3,SHORTS_MAX_SCENES=8;

/** 대본 규칙(교수님 Cardnews-shorts의 고조회 쇼츠 조사 규칙). 숏폼은 1분까지. */
const RULES=`너는 한국어 정보형 숏츠(30~60초) 대본 작가다. 아래 규칙을 모두 지켜 JSON으로만 답한다.

[구성]
1. 장 수는 요청한 수를 지킨다. 한 장에 메시지 하나만 담는다.
2. 1장 첫 문장은 놀라운 숫자나 질문으로 시작한다(사람들은 첫 3초에 넘길지 정한다).
3. 각 장 narration은 1~2문장, 공백 포함 40~90자. 모든 장 narration을 합쳐 공백 포함 300자 이내(약 50초, 1분을 넘지 않게). 소리 내어 읽기 쉬운 구어체 존댓말.
4. 숫자는 비교 대상과 함께 쓴다(예: 예측은 54%, 실제는 60.8%).
5. 장마다 가장 중요한 말 한 개를 *별표*로 감싼다(예: *누구에게*). 숫자는 별표를 치지 않는다.
6. 마지막 장은 보는 사람이 할 행동 하나로 끝낸다.
7. title은 영상 내내 위에 고정되는 제목이다. 두 줄을 ' / '로 나누고 한 줄 14자 이내.

[사실]
8. 참고 자료가 있으면 그 안의 사실·숫자만 쓴다. 자료에 없는 숫자를 지어내지 않는다. 자료에 적힌 한계를 어기는 권고·제목을 쓰지 않는다.
9. 대본에 쓴 모든 숫자와 사실 주장을 facts에 하나씩 적는다. 근거가 자료에 있으면 in_material=true, 없으면 false와 note에 '확인 필요: 무엇을 어디서 확인할지'.

[그림]
10. image_prompt는 그 장면을 넓게, image_prompt_2는 가까이 보여 주는 설명. 둘 다 영어. visual_style에 영상 전체 화풍을 영어 한 줄로. 장면 하나만, 분할 화면 금지. 실존 인물 얼굴·실제 브랜드 로고는 그리지 않게. 세로 화면(9:16)에서 주인공을 위쪽 3분의 2에.

JSON 모양: {"title":"줄1 / 줄2","visual_style":"...","scenes":[{"narration":"...","image_prompt":"...","image_prompt_2":"..."}],"facts":[{"claim":"...","in_material":true,"note":""}]}`;

const clean=(v:unknown,max:number)=>typeof v==='string'?v.trim().slice(0,max):'';
export function validateShortsRequest(b:Record<string,unknown>):ShortsRequest{
 const topic=clean(b.topic,200);if(Array.from(topic).length<4)throw new Error('주제를 네 글자 이상 적어 주세요.');
 const count=Number(b.count??5);if(!Number.isInteger(count)||count<SHORTS_MIN_SCENES||count>SHORTS_MAX_SCENES)throw new Error(`장 수는 ${SHORTS_MIN_SCENES}~${SHORTS_MAX_SCENES}장입니다.`);
 const r:ShortsRequest={topic,count,audience:clean(b.audience,200),material:clean(b.material,20000),instruction:clean(b.instruction,2000)};
 if(b.previous!==undefined&&b.previous!==null)r.previous=validateShortsScript(b.previous,{min:SHORTS_MIN_SCENES});
 return r;
}
export function shortsPrompt(r:ShortsRequest){
 return [RULES,`\n[요청]\n주제: ${r.topic}\n장 수: ${r.count}`,r.audience?`보는 사람: ${r.audience}`:'',
  r.material?`\n[참고 자료 — 이 안의 사실만 쓴다]\n${r.material}`:'\n[참고 자료 없음 — 일반 상식으로 쓰되, 모든 숫자·사실을 facts에 in_material=false로 적는다]',
  r.previous?`\n[이전 대본]\n${JSON.stringify(r.previous).slice(0,8000)}`:'',r.instruction?`\n[고칠 점]\n${r.instruction}`:''].filter(Boolean).join('\n');
}

/** AI 답(JSON)이나 화면에서 고친 대본을 검사해 정리한다. */
export function validateShortsScript(value:unknown,o:{min?:number;count?:number}={}):ShortsScript{
 let v=value;if(typeof v==='string'){try{v=JSON.parse(v.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim());}catch{throw new Error('AI 대본 형식을 읽지 못했어요. 다시 만들어 주세요.');}}
 if(!v||typeof v!=='object')throw new Error('대본 형식을 확인해 주세요.');
 const o2=v as Record<string,unknown>,raw=Array.isArray(o2.scenes)?o2.scenes:[];
 const scenes=raw.slice(0,SHORTS_MAX_SCENES).map((x,i)=>{const s=(x??{}) as Record<string,unknown>;const narration=clean(s.narration,200);
  if(!narration)throw new Error(`${i+1}장 내레이션이 비었어요.`);
  return {narration,imagePrompt:clean(s.imagePrompt??s.image_prompt,400),imagePrompt2:clean(s.imagePrompt2??s.image_prompt_2,400)};});
 const min=o.min??SHORTS_MIN_SCENES;if(scenes.length<min)throw new Error(`장면이 ${min}장보다 적어요.`);
 if(o.count&&scenes.length!==o.count)throw new Error(`요청한 ${o.count}장이 아니라 ${scenes.length}장이 왔어요. 다시 만들어 주세요.`);
 const facts=(Array.isArray(o2.facts)?o2.facts:[]).slice(0,40).map(x=>{const f=(x??{}) as Record<string,unknown>;
  return {claim:clean(f.claim,300),inMaterial:f.inMaterial===true||f.in_material===true,note:clean(f.note,300)};}).filter(f=>f.claim);
 const title=clean(o2.title,60)||'제목 없음';
 return {title,visualStyle:clean(o2.visualStyle??o2.visual_style,300),scenes,facts,...(o2.sample===true?{sample:true}:{})};
}

/** *별표* 핵심어를 빼고 강조 단어로 돌려준다(최대 5개, 글 안에 실제로 있는 것만). */
export function starKeywords(narration:string){
 const words:string[]=[];const text=narration.replace(/\*([^*]{1,30})\*/g,(_,w:string)=>{const t=w.trim();if(t&&!words.includes(t))words.push(t);return t;}).replace(/\*/g,'');
 return {text,keywords:words.filter(w=>text.includes(w)).slice(0,5)};
}
/** 내레이션으로 어림한 전체 길이(초). 장면마다 앞뒤 여유 1초. */
export function shortsSeconds(s:Pick<ShortsScript,'scenes'>){return Math.round(s.scenes.reduce((n,x)=>n+estimateNarrationSeconds(starKeywords(x.narration).text)+1,0));}
export const shortsTooLong=(s:Pick<ShortsScript,'scenes'>)=>shortsSeconds(s)>SHORT_MAX_SECONDS;
/** 위 고정 제목 두 줄. */
export const titleLines=(t:string)=>t.split(/\s*\/\s*/).map(x=>x.trim()).filter(Boolean).slice(0,2);

/** AI 없이(오프라인·시험) 자료 문장으로 예시 대본을 만든다. 사실 확인은 모두 '확인 필요'. */
export function sampleShortsScript(r:ShortsRequest):ShortsScript{
 const sentences=(r.material??'').split(/(?<=[.!?。])\s+|\n+/).map(x=>x.trim()).filter(x=>Array.from(x).length>=6);
 const pick=(i:number)=>sentences[i]??`${r.topic}, ${i+1}번째로 알아 둘 점이에요.`;
 const scenes=Array.from({length:r.count},(_,i)=>{const base=i===0?`${r.topic}, 알고 계셨나요? ${pick(0)}`:i===r.count-1?`지금 *${r.topic}* 확인해 보세요.`:pick(i);
  const first=base.match(/[가-힣A-Za-z0-9]{2,}/)?.[0];const narration=i===r.count-1||!first||base.includes('*')?base:base.replace(first,`*${first}*`);
  return {narration:Array.from(narration).slice(0,120).join(''),imagePrompt:`A scene about ${r.topic}, part ${i+1}`,imagePrompt2:`Close-up detail about ${r.topic}, part ${i+1}`};});
 const t=Array.from(r.topic);return {title:t.length>14?`${t.slice(0,14).join('')} / ${t.slice(14,28).join('')}`:`${r.topic} / 알아 두세요`,visualStyle:'warm natural editorial photography',scenes,facts:[],sample:true};
}
