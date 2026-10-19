// 타임라인 편집 계산(브라우저용): 장면 길이·순서, 자막 옮기기·늘이기. 결과는 늘 validateVideoDoc을 통과하는 문서다.
import {SCENE_MIN_SECONDS,SCENE_MAX_SECONDS,MAX_VIDEO_SCENES,type VideoDoc,type VideoScene,type Caption} from './scene-doc';

/** 타임라인 끌기는 0.1초 단위로 붙는다. 자막은 최소 0.2초. */
export const SNAP=.1,MIN_CAPTION=.2;
const r2=(n:number)=>Math.round(n*100)/100;
export const snap=(n:number,step=SNAP)=>r2(Math.round(n/step)*step);
const withScene=(doc:VideoDoc,i:number,scene:VideoScene):VideoDoc=>({...doc,scenes:doc.scenes.map((s,k)=>k===i?scene:s)});

/** 낭독이 있는 장면은 렌더할 때 음성 길이로 길이·자막 시간을 다시 정하므로 손으로 바꾸지 못한다. */
export const timingLocked=(s:Pick<VideoScene,'narration'>)=>!!s.narration.trim();

/**
 * 장면 길이 바꾸기(1~30초). 새 끝을 넘는 자막은 끝을 맞추고, 시작이 끝 0.1초 앞보다 늦은 자막은 뺀다.
 * dropped: 뺀 자막 수(알림용).
 */
export function resizeScene(doc:VideoDoc,i:number,seconds:number){
 const s=doc.scenes[i],len=Math.min(SCENE_MAX_SECONDS,Math.max(SCENE_MIN_SECONDS,snap(seconds)));
 const kept=s.captions.filter(c=>c.start<len-SNAP+1e-9);
 const captions=kept.map(c=>c.end>len?{...c,end:len}:c);
 return {doc:withScene(doc,i,{...s,seconds:len,captions}),dropped:s.captions.length-kept.length};
}

/** 장면 from을 to 자리로 옮긴다(to는 옮긴 뒤의 번호). */
export function moveScene(doc:VideoDoc,from:number,to:number):VideoDoc{
 const n=doc.scenes.length;if(from===to||from<0||from>=n||to<0||to>=n)return doc;
 const scenes=[...doc.scenes],[s]=scenes.splice(from,1);scenes.splice(to,0,s);return {...doc,scenes};
}

/** 끌어 놓은 x(초)가 들어갈 자리. 각 장면 가운데를 넘으면 그 뒤로 간다. */
export function dropIndex(scenes:Pick<VideoScene,'seconds'>[],from:number,at:number){
 let t=0,slot=0;
 for(const [k,s] of scenes.entries()){if(at>t+s.seconds/2)slot=k+1;t+=s.seconds;}
 // 자기 뒤로 옮길 때는 자기를 뺀 목록 기준 번호가 하나 준다.
 return Math.max(0,Math.min(scenes.length-1,slot>from?slot-1:slot));
}

const neighbors=(caps:Caption[],k:number,len:number)=>({lo:k>0?caps[k-1].end:0,hi:k<caps.length-1?caps[k+1].start:len});

/** 자막을 길이 그대로 옮긴다. 앞뒤 자막과 장면 끝을 넘지 않는다. */
export function moveCaption(doc:VideoDoc,i:number,k:number,start:number):VideoDoc{
 const s=doc.scenes[i],c=s.captions[k];if(!c)return doc;
 const len=r2(c.end-c.start),{lo,hi}=neighbors(s.captions,k,s.seconds);
 const at=r2(Math.min(Math.max(snap(start),lo),hi-len));
 if(at<lo-1e-9)return doc;
 return withScene(doc,i,{...s,captions:s.captions.map((x,j)=>j===k?{...x,start:at,end:r2(at+len)}:x)});
}

/** 자막 한쪽 끝을 옮긴다. 최소 0.2초, 앞뒤 자막과 장면 안에서. */
export function resizeCaption(doc:VideoDoc,i:number,k:number,edge:'start'|'end',value:number):VideoDoc{
 const s=doc.scenes[i],c=s.captions[k];if(!c)return doc;
 const {lo,hi}=neighbors(s.captions,k,s.seconds),v=snap(value);
 const next=edge==='start'?{...c,start:r2(Math.min(Math.max(v,lo),c.end-MIN_CAPTION))}:{...c,end:r2(Math.max(Math.min(v,hi),c.start+MIN_CAPTION))};
 if(next.start<lo-1e-9||next.end>hi+1e-9)return doc;
 return withScene(doc,i,{...s,captions:s.captions.map((x,j)=>j===k?next:x)});
}

/** 장면 안 at초에 자막을 하나 끼운다. 그 자리의 빈 칸(최소 0.2초)을 최대 2초까지 쓴다. 빈 칸이 없으면 null. */
export function insertCaption(doc:VideoDoc,i:number,at:number,text='새 자막'){
 const s=doc.scenes[i],t=snap(at);
 if(s.captions.some(c=>t>=c.start-1e-9&&t<c.end-1e-9))return null;
 const k=s.captions.filter(c=>c.end<=t+1e-9).length,hi=k<s.captions.length?s.captions[k].start:s.seconds;
 const end=r2(Math.min(hi,t+2));if(end-t<MIN_CAPTION-1e-9)return null;
 const captions=[...s.captions];captions.splice(k,0,{start:t,end,text});
 return {doc:withScene(doc,i,{...s,captions}),index:k};
}

/** 끝에 브랜드색 장면을 하나 더한다(최대 20개). */
export function appendScene(doc:VideoDoc,id:string):VideoDoc|null{
 if(doc.scenes.length>=MAX_VIDEO_SCENES)return null;
 return {...doc,scenes:[...doc.scenes,{id,headline:'새 장면',body:'',captions:[],narration:'',motion:'fade',seconds:3,background:doc.accent}]};
}
export function duplicateScene(doc:VideoDoc,i:number,id:string):VideoDoc|null{
 if(doc.scenes.length>=MAX_VIDEO_SCENES)return null;
 const scenes=[...doc.scenes];scenes.splice(i+1,0,{...structuredClone(doc.scenes[i]),id});return {...doc,scenes};
}
/** 편집기 문서는 장면이 2개 이상이어야 한다. */
export function removeScene(doc:VideoDoc,i:number):VideoDoc|null{
 if(doc.scenes.length<=2)return null;return {...doc,scenes:doc.scenes.filter((_,k)=>k!==i)};
}
export function removeCaption(doc:VideoDoc,i:number,k:number):VideoDoc{
 const s=doc.scenes[i];return withScene(doc,i,{...s,captions:s.captions.filter((_,j)=>j!==k)});
}
