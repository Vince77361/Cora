import type {VideoDoc,SceneChart,VideoScene} from './scene-doc';
import {splitSentences,SCENE_MIN_SECONDS,MAX_VIDEO_SCENES} from './scene-doc';
import type {FontId} from './text-outline';

/** Pure edits on a video document. Every function returns a new document and leaves the input unchanged. */
const copy=(d:VideoDoc):VideoDoc=>structuredClone(d);
const HEX=/^#[0-9a-fA-F]{6}$/;
const occurrences=(text:string,word:string)=>word?text.split(word).length-1:0;

/** How many times a word appears in the captions of the whole video (the "모두 바꾸기 (n)" count). */
export const countWord=(d:VideoDoc,word:string)=>d.scenes.reduce((n,s)=>n+s.captions.reduce((m,c)=>m+occurrences(c.text,word),0),0);

/**
 * D122 word fix. One caption: that caption and the matching narration sentence change, so the voice says the
 * corrected sentence on the next render. `all`: every caption and narration in the video.
 */
export function replaceWord(d:VideoDoc,from:string,to:string,where:{scene:number;caption:number}|{all:true}):VideoDoc{
 if(!from.trim())throw new Error('바꿀 단어를 입력해 주세요.');
 if(to.length>200)throw new Error('바꿀 글은 200자 이내입니다.');
 const out=copy(d);
 if('all' in where){for(const s of out.scenes){s.captions.forEach(c=>{c.text=c.text.split(from).join(to);});s.narration=s.narration.split(from).join(to);}return out;}
 const s=out.scenes[where.scene],c=s?.captions[where.caption];if(!c)throw new Error('고칠 자막을 찾을 수 없습니다.');
 const before=c.text;c.text=before.split(from).join(to);
 if(s.narration.includes(before))s.narration=s.narration.replace(before,c.text);
 return out;
}

/** D119: characters (code points), never bytes. Over the limit is a warning; nothing is blocked. */
export function textLimit(text:string,max:number|undefined){const count=Array.from(text).length;return {count,max:max??null,over:max!==undefined&&count>max};}

/** D121: the chosen scene's photo is replaced in one step. */
export function swapPhoto(d:VideoDoc,scene:number,image:string):VideoDoc{
 if(!Number.isInteger(scene)||scene<0||scene>=d.scenes.length)throw new Error('사진을 바꿀 장면을 골라 주세요.');
 const out=copy(d);out.scenes[scene].image=image;return out;
}
export const usedPhotos=(d:VideoDoc)=>new Set(d.scenes.flatMap(s=>s.image?[s.image]:[]));

/** D120: "이 글만" sets a scene override; "전체 글" sets the video style and clears every scene override. */
export function setTextStyle(d:VideoDoc,style:{font?:FontId;color?:string},where:{scene:number}|{all:true}):VideoDoc{
 if(style.font!==undefined&&style.font!=='pretendard'&&style.font!=='noto-sans-kr')throw new Error('번들 글꼴(프리텐다드, Noto Sans KR)만 쓸 수 있습니다.');
 if(style.color!==undefined&&!HEX.test(style.color))throw new Error('글자 색은 #RRGGBB 형식입니다.');
 const out=copy(d);
 if('all' in where){if(style.font)out.font=style.font;if(style.color)out.textColor=style.color;for(const s of out.scenes){delete s.font;delete s.textColor;}return out;}
 const s=out.scenes[where.scene];if(!s)throw new Error('글자 스타일을 바꿀 장면을 골라 주세요.');
 if(style.font)s.font=style.font;if(style.color)s.textColor=style.color;return out;
}

/** F055: chart rows as plain text, one "이름: 숫자" per line (commas in numbers are fine). */
export const chartToText=(c:SceneChart|undefined)=>c?c.items.map(i=>`${i.label}: ${i.value}`).join('\n'):'';
export function chartFromText(text:string,unit:string):SceneChart|undefined{
 const lines=text.split('\n').map(l=>l.trim()).filter(Boolean);if(!lines.length)return undefined;
 return {unit:unit.trim(),items:lines.map((l,k)=>{const m=/^(.+?)\s*[:：]\s*([\d,]+(?:\.\d+)?)\s*$/.exec(l);if(!m)throw new Error(`차트 ${k+1}번째 줄은 "이름: 숫자" 형식으로 적어 주세요.`);return {label:m[1].trim(),value:Number(m[2].replace(/,/g,''))};})};
}

/**
 * Split one scene into two at `at` seconds (each part keeps at least 1 s). Captions go to the part they start in
 * (a caption crossing the cut is shortened to it); a video clip continues where the first part stopped;
 * narration follows its captions when they match sentence for sentence, otherwise it stays with the first part.
 */
export function splitScene(d:VideoDoc,index:number,at:number,newId:string):VideoDoc{
 const s=d.scenes[index];if(!s)throw new Error('나눌 장면을 골라 주세요.');
 if(d.scenes.length>=MAX_VIDEO_SCENES)throw new Error(`장면은 ${MAX_VIDEO_SCENES}개까지입니다.`);
 const cut=Math.round(at*10)/10;
 if(!(cut>=SCENE_MIN_SECONDS&&s.seconds-cut>=SCENE_MIN_SECONDS))throw new Error(`나눌 위치는 ${SCENE_MIN_SECONDS}~${Math.round((s.seconds-SCENE_MIN_SECONDS)*10)/10}초 사이여야 합니다.`);
 const r=(n:number)=>Math.round(n*100)/100;
 const firstCaps=s.captions.filter(c=>c.start<cut).map(c=>({...c,end:Math.min(c.end,cut)}));
 const secondCaps=s.captions.filter(c=>c.start>=cut).map(c=>({...c,start:r(c.start-cut),end:r(c.end-cut)}));
 const sentences=splitSentences(s.narration),byCaption=sentences.length===s.captions.length&&sentences.length>0;
 const a:VideoScene={...structuredClone(s),seconds:cut,captions:firstCaps,narration:byCaption?sentences.slice(0,firstCaps.length).join(' '):s.narration};
 const b:VideoScene={...structuredClone(s),id:newId,seconds:r(s.seconds-cut),captions:secondCaps,narration:byCaption?sentences.slice(firstCaps.length).join(' '):''};
 if(s.video){const speed=s.video.speed??1,mid=Math.min(s.video.end,r(s.video.start+cut*speed));a.video={...s.video,end:mid};
  if(mid<s.video.end)b.video={...s.video,start:mid};else delete b.video;}
 if(s.sfx){a.sfx=s.sfx.filter(x=>x.at<cut);b.sfx=s.sfx.filter(x=>x.at>=cut).map(x=>({...x,at:r(x.at-cut)}));if(!a.sfx.length)delete a.sfx;if(!b.sfx.length)delete b.sfx;}
 const out=copy(d);out.scenes.splice(index,1,a,b);return out;
}

/** Undo/redo stacks for the editor. Snapshots are whole documents; at most `limit` are kept. */
export interface History {past:VideoDoc[];future:VideoDoc[]}
export const emptyHistory=():History=>({past:[],future:[]});
export const recordEdit=(h:History,before:VideoDoc,limit=50):History=>({past:[...h.past,before].slice(-limit),future:[]});
export function undoEdit(h:History,current:VideoDoc){const prev=h.past.at(-1);if(!prev)return null;return {doc:prev,history:{past:h.past.slice(0,-1),future:[current,...h.future]}};}
export function redoEdit(h:History,current:VideoDoc){const next=h.future[0];if(!next)return null;return {doc:next,history:{past:[...h.past,current],future:h.future.slice(1)}};}
