/** Constraints already promised by the selected-plan prompt. They are not a semantic quality score. */
export const selectedCopyContract = {version:1,headlineMax:30,firstBodyMax:80,bodyMax:150,captionMax:500,repeatedCard:false} as const;

export function validateSelectedCopy(value:unknown):void {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('AI_OUTPUT_FORMAT');
 const v=value as Record<string,unknown>;
 if(!Array.isArray(v.slides)||!v.slides.length||typeof v.caption!=='string'||v.caption.length>selectedCopyContract.captionMax)throw new Error('AI_OUTPUT_FORMAT');
 const seen=new Set<string>();
 for(let index=0;index<v.slides.length;index++){
  const slide=v.slides[index];
  if(!slide||typeof slide!=='object'||Array.isArray(slide)||typeof slide.headline!=='string'||typeof slide.body!=='string'||slide.headline.length>selectedCopyContract.headlineMax||slide.body.length>(index===0?selectedCopyContract.firstBodyMax:selectedCopyContract.bodyMax))throw new Error('AI_OUTPUT_FORMAT');
  // Preserve the answer byte-for-byte. NFC/case/punctuation/space equivalence is only used to detect duplicates.
  const normalize=(text:string)=>text.normalize('NFC').toLocaleLowerCase('ko-KR').replace(/[\p{P}\p{Z}\s]+/gu,'');
  const message=JSON.stringify([normalize(slide.headline),normalize(slide.body)]);
  if(!normalize(slide.headline)||seen.has(message))throw new Error('AI_OUTPUT_FORMAT');
  seen.add(message);
 }
}
