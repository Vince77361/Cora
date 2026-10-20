// AI로 사진 만들기(카드 한 장·영상 장면 하나): 사람이 적은 한 줄 설명을 그림 AI 지시문으로. 화면·서버가 같이 쓴다.
import {OBJECT_FIRST,NO_TEXT_RULE,accentWord} from './photo-plan';

export type QuickTarget='card'|'video';
export const QUICK_IMAGE_MAX=300;
/** 비율 → 공급사 그림 크기. */
export function quickImageSize(ratio:string|undefined):'portrait_4_3'|'portrait_16_9'|'landscape_16_9'|'square_hd'{
 return ratio==='9:16'?'portrait_16_9':ratio==='16:9'?'landscape_16_9':ratio==='1:1'?'square_hd':'portrait_4_3';
}
/** 설명이 비면 카드·장면 글로 장면을 만든다. 글자는 그리지 않는다. */
export function quickImagePrompt(o:{description:string;headline?:string;body?:string;brand?:string;accent?:string;target:QuickTarget}){
 const d=o.description.trim(),topic=[o.headline,o.body].filter(x=>x?.trim()).join(' — ');
 if(!d&&!topic)throw new Error('어떤 사진이 필요한지 한 줄로 적어 주세요.');
 if(Array.from(d).length>QUICK_IMAGE_MAX)throw new Error(`사진 설명은 ${QUICK_IMAGE_MAX}자 이내로 적어 주세요.`);
 return [
  `Candid editorial lifestyle photograph for ${o.target==='video'?'a scene of a short vertical brand video':'an Instagram card-news post'} by ${o.brand?.trim()||'a small local brand'}.`,
  d?`Subject (Korean, depict it visually and never write it): ${d}.`:`Topic (Korean, depict the situation visually and never write it): ${Array.from(topic).slice(0,200).join('')}.`,
  'Shot on 35mm film, natural light, shallow depth of field, warm realistic tones, one clear subject, uncluttered background.',
  OBJECT_FIRST,(o.accent?accentWord(o.accent):'').trim(),NO_TEXT_RULE,
 ].filter(Boolean).join(' ');
}
