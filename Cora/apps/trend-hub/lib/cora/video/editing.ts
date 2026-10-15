import type {VideoDoc,SceneChart} from './scene-doc';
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
