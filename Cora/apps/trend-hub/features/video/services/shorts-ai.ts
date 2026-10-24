// AI로 숏폼 만들기(서버): 대본 만들기(AI 1회 · 오프라인이면 예시 대본) → 고친 대본으로 숏폼 영상 문서 만들기.
import {STARTER_TEMPLATES} from '../utils/starter-templates';
import {docFromTemplate} from './editor-store';
import {validateVideoDoc,SHORT_MAX_SECONDS,type VideoDoc,type TextLayer} from '../utils/scene-doc';
import {validateShortsRequest,validateShortsScript,shortsPrompt,sampleShortsScript,starKeywords,shortsSeconds,titleLines,type ShortsScript} from '../utils/shorts-script';

export interface ShortsAiDeps {
 offline:boolean;
 reserve:()=>string;record:(run:string,out:{text:string;provider?:string;model?:string})=>void;fail:(run:string,e:unknown)=>void;
 generate:(prompt:string)=>Promise<{text:string;provider?:string;model?:string}>;
}
/** 대본 만들기. 오프라인(AI 꺼짐)이면 비용 없이 자료 문장으로 예시 대본을 돌려준다. */
export async function shortsScript(input:Record<string,unknown>,d:ShortsAiDeps):Promise<{script:ShortsScript;seconds:number;tooLong:boolean;sample:boolean}>{
 const r=validateShortsRequest(input);
 let script:ShortsScript;
 if(d.offline)script=sampleShortsScript(r);
 else{const run=d.reserve();let out;try{out=await d.generate(shortsPrompt(r));}catch(e){d.fail(run,e);throw e;}d.record(run,out);script=validateShortsScript(out.text,{count:r.count});}
 const seconds=shortsSeconds(script);
 return {script,seconds,tooLong:seconds>SHORT_MAX_SECONDS,sample:!!script.sample};
}

/** 위 고정 제목 두 줄(노랑·흰색)을 장면마다 같은 자리에 둔다. */
function titleLayers(title:string,seconds:number):TextLayer[]{
 return titleLines(title).map((line,i)=>({id:`shorts-title-${i}`,kind:'text',text:line,size:64,weight:700,color:i===0?'#ffd84d':'#ffffff',align:'center',lineHeight:1.15,letterSpacing:0,
  start:0,end:seconds,x:.06,y:Number((.055+i*.048).toFixed(3)),w:.88,anim:'none'}));
}
/** 대본 → 숏폼(9:16) 영상 문서. 장면 글 대신 위 고정 제목 + 자막(핵심어 노랑) + 사진 칸. */
export function shortsDoc(script:ShortsScript,o:{brand:string;accent:string}):VideoDoc{
 const t=STARTER_TEMPLATES.find(x=>x.id==='narrated-scenes')!;
 const parts=script.scenes.map(s=>starKeywords(s.narration));
 const doc=docFromTemplate(t,{brand:o.brand||'브랜드',accent:o.accent},{beats:parts.map(p=>({narration:p.text,headline:''}))});
 doc.scenes.forEach((sc,i)=>{if(parts[i].keywords.length)sc.keywords=parts[i].keywords;delete sc.tag;sc.layers=titleLayers(script.title,sc.seconds);});
 // 교수님 숏츠처럼 장면 사이는 전환 없이 바로 넘어간다(화면 변화는 장면 안의 2~3초 컷이 맡는다).
 doc.format='short';doc.captionStyle='basic';doc.transition='cut';doc.scenes.forEach(sc=>{delete sc.transition;});
 const v=validateVideoDoc(doc),total=v.scenes.reduce((n,x)=>n+x.seconds,0);
 if(total>SHORT_MAX_SECONDS)throw new Error(`숏폼은 ${SHORT_MAX_SECONDS}초까지예요(지금 약 ${Math.round(total)}초). 장이나 내레이션을 줄이거나 일반 영상(롱폼)으로 만들어 주세요.`);
 return v;
}
export {validateShortsScript};
