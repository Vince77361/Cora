import {estimateNarrationSeconds} from './narration';
import type {SceneMotion,CaptionPreset} from './video-template';
import type {FontId} from './text-outline';
import {OPENAI_VOICES} from './voices';
import {validateGrade,isNeutral,type ColorGrade} from './grade';
import {validateSfx,type SceneSfx} from './sfx';

/**
 * D93/D98 editable video document: each scene has a photo or a brand-color card, on-screen title/body,
 * sentence captions with their own start/end inside the scene, an optional narration and a motion.
 */
export interface Caption {start:number;end:number;text:string}
export interface VideoScene {id:string;headline:string;body:string;image?:string;background?:string;captions:Caption[];narration:string;motion:SceneMotion;seconds:number;keywords?:string[];font?:FontId;textColor?:string;video?:{source:string;start:number;end:number;speed?:number};chart?:SceneChart;frame?:SceneFrame;color?:ColorGrade;sfx?:SceneSfx[]}
/** Where the photo/video sits in the frame: x,y is the point kept in view (0..1), zoom 1..3 (1 = just fills). */
export interface SceneFrame {x:number;y:number;zoom:number}
export const CLIP_SPEEDS=[.5,.75,1,1.25,1.5,2] as const;
/** F055: a simple bar chart drawn on the scene (2–6 bars), labels in the bundled font. */
export interface SceneChart {unit:string;items:{label:string;value:number}[]}
export interface VideoBgm {file:string;title:string;author:string;source:string;license:string;start:number;volume:number;fadeIn:number;fadeOut:number;duck:boolean}
export interface VideoDoc {ratio:'4:5'|'1:1'|'9:16'|'16:9';font:FontId;textColor?:string;brand:string;accent:string;captionStyle:CaptionPreset;transition:'cut'|'fade'|'crossfade';scenes:VideoScene[];bgm?:VideoBgm;voice?:VideoVoice;progress?:boolean;captionAnim?:'typewriter'}
/** F041: narration voice (an OpenAI voice name) and speed; the free synthetic voice ignores both. */
export interface VideoVoice {name:(typeof OPENAI_VOICES)[number];speed:number}

export const SCENE_MIN_SECONDS=1,SCENE_MAX_SECONDS=30,MAX_VIDEO_SCENES=20;
const HEX=/^#[0-9a-fA-F]{6}$/,IMAGE=/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const round=(n:number)=>Math.round(n*100)/100;
const str=(v:unknown,max:number,label:string,required=false)=>{if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)||(required&&!v.trim()))throw new Error(`${label}을 확인해 주세요.`);return v;};

/** Sentence split for captions: ends at . ! ? … and their full-width forms, keeps the mark. */
export function splitSentences(text:string){
 return text.replace(/\s+/g,' ').trim().split(/(?<=[.!?…。！？])\s+/).map(s=>s.trim()).filter(Boolean);
}
/** Captions laid over `seconds` in proportion to each sentence's estimated reading time (narration.ts rate). */
export function captionsFromText(text:string,seconds:number):Caption[]{
 const sentences=splitSentences(text);if(!sentences.length)return [];
 const weights=sentences.map(s=>Math.max(.5,estimateNarrationSeconds(s))),total=weights.reduce((a,b)=>a+b,0);
 let t=0;return sentences.map((s,i)=>{const start=round(t);t+=seconds*weights[i]/total;return {start,end:i===sentences.length-1?round(seconds):round(t),text:s};});
}

export function validateVideoDoc(value:unknown):VideoDoc{
 if(!value||typeof value!=='object')throw new Error('영상 문서 형식을 확인해 주세요.');
 const v=value as Record<string,unknown>;
 if(!['4:5','1:1','9:16','16:9'].includes(v.ratio as string))throw new Error('영상 비율을 확인해 주세요.');
 if(v.font!=='pretendard'&&v.font!=='noto-sans-kr')throw new Error('번들 글꼴(pretendard, noto-sans-kr)만 쓸 수 있습니다.');
 if(typeof v.accent!=='string'||!HEX.test(v.accent))throw new Error('브랜드 색은 #RRGGBB 형식입니다.');
 if(!['basic','yellow','brand-box','top-small'].includes(v.captionStyle as string))throw new Error('자막 스타일을 확인해 주세요.');
 if(v.transition!=='cut'&&v.transition!=='fade'&&v.transition!=='crossfade')throw new Error('장면 전환을 확인해 주세요.');
 if(!Array.isArray(v.scenes)||v.scenes.length<2||v.scenes.length>MAX_VIDEO_SCENES)throw new Error(`장면은 2~${MAX_VIDEO_SCENES}개입니다.`);
 const ids=new Set<string>();
 const scenes=v.scenes.map((raw,i)=>{
  const s=raw as Record<string,unknown>,n=i+1;
  if(typeof s.id!=='string'||!/^[\w-]{1,60}$/.test(s.id)||ids.has(s.id))throw new Error(`${n}번 장면 아이디를 확인해 주세요.`);ids.add(s.id);
  if(typeof s.seconds!=='number'||!(s.seconds>=SCENE_MIN_SECONDS&&s.seconds<=SCENE_MAX_SECONDS))throw new Error(`${n}번 장면 길이는 ${SCENE_MIN_SECONDS}~${SCENE_MAX_SECONDS}초입니다.`);
  if(!['none','fade','slide','zoom'].includes(s.motion as string))throw new Error(`${n}번 장면 움직임을 확인해 주세요.`);
  if(s.image!==undefined&&(typeof s.image!=='string'||s.image.length>8_000_000||!IMAGE.test(s.image)))throw new Error(`${n}번 장면 사진 형식을 확인해 주세요.`);
  if(s.background!==undefined&&(typeof s.background!=='string'||!HEX.test(s.background)))throw new Error(`${n}번 장면 배경 색을 확인해 주세요.`);
  if(!Array.isArray(s.captions)||s.captions.length>20)throw new Error(`${n}번 장면 자막 목록을 확인해 주세요.`);
  let last=0;
  const captions=s.captions.map(c=>{const x=c as Record<string,unknown>;
   if(typeof x.start!=='number'||typeof x.end!=='number'||x.start<last-1e-6||x.end<=x.start||x.end>(s.seconds as number)+1e-6)throw new Error(`${n}번 장면 자막 시간은 장면 안에서 겹치지 않고 순서대로여야 합니다.`);
   last=x.end;return {start:x.start,end:x.end,text:str(x.text,200,`${n}번 장면 자막`,true)};});
  const scene:VideoScene={id:s.id,headline:str(s.headline,120,`${n}번 장면 제목`),body:str(s.body,300,`${n}번 장면 본문`),captions,narration:str(s.narration??'',1000,`${n}번 장면 낭독문`),motion:s.motion as SceneMotion,seconds:s.seconds};
  if(s.image!==undefined)scene.image=s.image as string;if(s.background!==undefined)scene.background=s.background as string;
  if(s.video!==undefined){const x=s.video as Record<string,unknown>;
   if(!x||typeof x.source!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x.source)||typeof x.start!=='number'||typeof x.end!=='number'||!(x.start>=0)||!(x.end>x.start)||x.end-x.start>60)throw new Error(`${n}번 장면 영상 구간을 확인해 주세요(최대 60초).`);
   scene.video={source:x.source,start:x.start,end:x.end};
   if(x.speed!==undefined&&x.speed!==1){if(!(CLIP_SPEEDS as readonly unknown[]).includes(x.speed))throw new Error(`${n}번 장면 영상 속도는 ${CLIP_SPEEDS.join('·')}배 중 하나입니다.`);scene.video.speed=x.speed as number;}}
  if(s.font!==undefined){if(s.font!=='pretendard'&&s.font!=='noto-sans-kr')throw new Error(`${n}번 장면 글꼴은 번들 글꼴만 쓸 수 있습니다.`);scene.font=s.font;}
  if(s.textColor!==undefined){if(typeof s.textColor!=='string'||!HEX.test(s.textColor))throw new Error(`${n}번 장면 글자 색은 #RRGGBB 형식입니다.`);scene.textColor=s.textColor;}
  if(s.keywords!==undefined){if(!Array.isArray(s.keywords)||s.keywords.length>5)throw new Error(`${n}번 장면 강조 단어를 확인해 주세요.`);scene.keywords=s.keywords.map(k=>str(k,30,`${n}번 장면 강조 단어`,true));}
  if(s.chart!==undefined){const c=s.chart as Record<string,unknown>;
   if(!c||!Array.isArray(c.items)||c.items.length<2||c.items.length>6)throw new Error(`${n}번 장면 차트는 막대 2~6개입니다.`);
   scene.chart={unit:str(c.unit??'',6,`${n}번 장면 차트 단위`),items:c.items.map(raw=>{const it=raw as Record<string,unknown>;
    if(!it||typeof it.value!=='number'||!(it.value>=0&&it.value<=1e9))throw new Error(`${n}번 장면 차트 값은 0 이상 숫자입니다.`);
    return {label:str(it.label,14,`${n}번 장면 차트 항목 이름`,true),value:it.value};})};}
  if(s.frame!==undefined){const f=s.frame as Record<string,unknown>,ok=(v:unknown,a:number,b:number)=>typeof v==='number'&&v>=a&&v<=b;
   if(!f||!ok(f.x,0,1)||!ok(f.y,0,1)||!ok(f.zoom,1,3))throw new Error(`${n}번 장면 화면 위치·확대를 확인해 주세요(확대 1~3배).`);
   if(!(f.x===.5&&f.y===.5&&f.zoom===1))scene.frame={x:round(f.x as number),y:round(f.y as number),zoom:round(f.zoom as number)};}
  if(s.color!==undefined){const g=validateGrade(s.color,`${n}번 장면`);if(!isNeutral(g))scene.color=g;}
  if(s.sfx!==undefined){const fx=validateSfx(s.sfx,`${n}번 장면`,s.seconds as number);if(fx.length)scene.sfx=fx;}
  return scene;
 });
 const doc:VideoDoc={ratio:v.ratio as VideoDoc['ratio'],font:v.font,brand:str(v.brand,60,'브랜드 이름'),accent:v.accent,captionStyle:v.captionStyle as CaptionPreset,transition:v.transition,scenes};
 if(v.textColor!==undefined){if(typeof v.textColor!=='string'||!HEX.test(v.textColor))throw new Error('글자 색은 #RRGGBB 형식입니다.');doc.textColor=v.textColor;}
 if(v.bgm!==undefined)doc.bgm=bgm(v.bgm);
 if(v.voice!==undefined)doc.voice=voice(v.voice);
 if(v.captionAnim!==undefined&&v.captionAnim!=='none'){if(v.captionAnim!=='typewriter')throw new Error('자막 등장 방식을 확인해 주세요.');doc.captionAnim='typewriter';}
 if(v.progress!==undefined){if(typeof v.progress!=='boolean')throw new Error('진행 막대 설정을 확인해 주세요.');if(v.progress)doc.progress=true;}
 return doc;
}
export function voice(value:unknown):VideoVoice{
 const v=value as Record<string,unknown>;
 if(!v||typeof v!=='object'||!(OPENAI_VOICES as readonly unknown[]).includes(v.name))throw new Error('목소리를 목록에서 골라 주세요.');
 if(typeof v.speed!=='number'||!(v.speed>=.7&&v.speed<=1.3))throw new Error('말 빠르기는 0.7~1.3배 사이입니다.');
 return {name:v.name as VideoVoice['name'],speed:Math.round(v.speed*100)/100};
}
function bgm(value:unknown):VideoBgm{
 const b=(value??{}) as Record<string,unknown>,num=(k:string,lo:number,hi:number)=>{const n=b[k];if(typeof n!=='number'||!(n>=lo&&n<=hi))throw new Error(`배경음악 ${k} 값은 ${lo}~${hi}입니다.`);return n;};
 if(typeof b.file!=='string'||!/^[\w.-]{1,120}$/.test(b.file))throw new Error('배경음악 파일을 확인해 주세요.');
 if(typeof b.duck!=='boolean')throw new Error('배경음악의 말할 때 낮추기 값을 확인해 주세요.');
 return {file:b.file,title:str(b.title,120,'음원 이름',true),author:str(b.author,120,'작곡가'),source:str(b.source,200,'음원 출처',true),license:str(b.license,200,'이용 조건',true),start:num('start',0,3600),volume:num('volume',0,1),fadeIn:num('fadeIn',0,10),fadeOut:num('fadeOut',0,10),duck:b.duck};
}
