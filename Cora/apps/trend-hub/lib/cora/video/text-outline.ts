import path from 'node:path';
import opentype from 'opentype.js';

/**
 * D143/D68 text drawing for rendered cards and video frames. Text is converted to vector outlines from the
 * bundled font files, so the server never falls back to whatever fonts it happens to have (Blotato rendered
 * Korean as boxes that way). Characters the bundled font cannot draw are refused before rendering.
 */
export type FontId='pretendard'|'noto-sans-kr';
export type Weight=400|700;
export const BUNDLED_FONTS:{id:FontId;label:string;sample:string;files:Record<Weight,string>}[]=[
 {id:'pretendard',label:'프리텐다드',sample:'점심시간, 오늘도 짧죠',files:{400:'Pretendard-Regular.otf',700:'Pretendard-Bold.otf'}},
 {id:'noto-sans-kr',label:'Noto Sans KR',sample:'점심시간, 오늘도 짧죠',files:{400:'NotoSansKR-Regular.otf',700:'NotoSansKR-Bold.otf'}},
];
const fontDir=()=>process.env.CORA_BUNDLED_FONT_DIR||path.join(process.cwd(),'assets','fonts');
const cache=new Map<string,opentype.Font>();
export function bundledFont(id:FontId,weight:Weight=400){
 const entry=BUNDLED_FONTS.find(f=>f.id===id);if(!entry)throw new Error('번들 글꼴만 쓸 수 있습니다: '+BUNDLED_FONTS.map(f=>f.id).join(', '));
 const file=path.join(fontDir(),entry.files[weight]);let font=cache.get(file);
 if(!font){try{font=opentype.loadSync(file);}catch{throw new Error(`번들 글꼴 파일을 읽지 못했습니다: ${entry.files[weight]}`);}cache.set(file,font);}
 return font;
}
const drawable=(ch:string)=>!/^\s$/.test(ch);
/** Characters that produce ink (spaces do not); the unit a typewriter caption reveals. */
export const inkCount=(text:string)=>Array.from(text).filter(drawable).length;
/** Characters (by code point) that the bundled font has no glyph for, in order of first appearance. */
export function missingGlyphs(text:string,id:FontId):string[]{
 const fonts=[bundledFont(id,400),bundledFont(id,700)],out:string[]=[];
 for(const ch of Array.from(text))if(drawable(ch)&&!out.includes(ch)&&fonts.some(f=>f.charToGlyphIndex(ch)===0))out.push(ch);
 return out;
}
export function assertGlyphs(texts:string[],id:FontId){
 const missing=[...new Set(texts.flatMap(t=>missingGlyphs(t,id)))];
 if(missing.length)throw new Error(`글꼴에 없는 글자가 있어 렌더하지 않았습니다: ${missing.join(' ')} (${BUNDLED_FONTS.find(f=>f.id===id)!.label}). 그 글자를 지우거나 바꿔 주세요.`);
}

export interface LayoutOptions {font:FontId;weight:Weight;size:number;maxWidth:number;lineHeight?:number;letterSpacing?:number}
export interface Line {text:string;width:number}
const measure=(font:opentype.Font,text:string,o:LayoutOptions)=>font.getAdvanceWidth(text,o.size,{kerning:true})+Math.max(0,Array.from(text).length-1)*(o.letterSpacing??0);
/** Word wrap; a single word wider than the line (common in Korean) is broken between characters. */
export function layoutText(text:string,o:LayoutOptions){
 const font=bundledFont(o.font,o.weight),lines:Line[]=[];
 const push=(t:string)=>lines.push({text:t,width:measure(font,t,o)});
 for(const paragraph of text.replace(/\r/g,'').split('\n')){
  let line='';
  for(const word of paragraph.split(/ +/).filter(Boolean)){
   const candidate=line?line+' '+word:word;
   if(measure(font,candidate,o)<=o.maxWidth){line=candidate;continue;}
   if(line){push(line);line='';}
   if(measure(font,word,o)<=o.maxWidth){line=word;continue;}
   for(const ch of Array.from(word)){if(line&&measure(font,line+ch,o)>o.maxWidth){push(line);line='';}line+=ch;}
  }
  push(line);
 }
 const lh=o.lineHeight??1.3;
 return {lines,height:Math.round(o.size*lh*lines.length),lineHeight:lh};
}

export interface TextSvgOptions extends LayoutOptions {x:number;y:number;align:'left'|'center'|'right';color:string;highlight?:{words:string[];color:string};
 /** Draw only the first n visible characters; the rest keep their place (typewriter captions). */
 visible?:number}
const HEX=/^#[0-9a-fA-F]{6}$/;
/** SVG <path> elements for the text block whose top-left (or top-centre/right) is x,y. */
export function textSvg(text:string,o:TextSvgOptions){
 if(!HEX.test(o.color)||(o.highlight&&!HEX.test(o.highlight.color)))throw new Error('글자 색은 #RRGGBB 형식입니다.');
 assertGlyphs([text],o.font);
 const font=bundledFont(o.font,o.weight),{lines,lineHeight}=layoutText(text,o);
 const ascent=font.ascender/font.unitsPerEm*o.size,words=(o.highlight?.words??[]).filter(Boolean);
 const parts:string[]=[];let shown=0;
 lines.forEach((line,i)=>{
  let x=o.align==='center'?o.x-line.width/2:o.align==='right'?o.x-line.width:o.x;
  const baseline=o.y+ascent+i*o.size*lineHeight;
  for(const seg of segments(line.text,words)){
   for(const ch of Array.from(seg.text)){
    const d=drawable(ch)&&(o.visible===undefined||shown++<o.visible)?font.getPath(ch,x,baseline,o.size).toPathData(2):'';
    if(d)parts.push(`<path d="${d}" fill="${seg.hit?o.highlight!.color:o.color}"/>`);
    x+=font.getAdvanceWidth(ch,o.size,{kerning:true})+(o.letterSpacing??0);
   }
  }
 });
 return parts.join('');
}
function segments(text:string,words:string[]){
 if(!words.length)return [{text,hit:false}];
 const out:{text:string;hit:boolean}[]=[];let rest=text;
 while(rest){
  let best=-1,word='';for(const w of words){const i=rest.indexOf(w);if(i>=0&&(best<0||i<best)){best=i;word=w;}}
  if(best<0){out.push({text:rest,hit:false});break;}
  if(best>0)out.push({text:rest.slice(0,best),hit:false});out.push({text:word,hit:true});rest=rest.slice(best+word.length);
 }
 return out;
}
