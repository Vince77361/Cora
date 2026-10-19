// 편집기 뷰어의 재생 계산(브라우저용). 숫자는 최종 렌더(render/scene-video.ts)의 FFmpeg 필터와 같다.
import type {VideoDoc,VideoScene,SceneFrame,Caption,LayerBase} from './scene-doc';

export const FPS=30,MOTION_FADE_SECONDS=.6,TRANSITION_SECONDS=.3,SLIDE_SECONDS=.5;
/** 매거진 글자 층: 0.15초 뒤 0.6초 동안 나타난다. 확대는 6%까지, 밀기는 1.08배로 키운 채 옆으로 흐른다. */
export const TEXT_FADE_START=.15,TEXT_FADE_SECONDS=.6,ZOOM_AMOUNT=.06,SLIDE_ZOOM=1.08;
/** 요소 나타남: 0.4초, 떠오름은 아래 40px(화면 px)에서. */
export const LAYER_ANIM_SECONDS=.4,LAYER_RISE_PX=40;

const clamp=(n:number,a=0,b=1)=>Math.min(b,Math.max(a,n));
const f4=(n:number)=>+n.toFixed(4);
export const totalSeconds=(scenes:Pick<VideoScene,'seconds'>[])=>Math.round(scenes.reduce((n,s)=>n+s.seconds,0)*100)/100;
/** 장면마다 전체 영상에서의 시작 시각. */
export function sceneStarts(scenes:Pick<VideoScene,'seconds'>[]){let t=0;return scenes.map(s=>{const at=t;t+=s.seconds;return at;});}

/** 장면을 고를 때 보여 줄 시각: 시작에서 조금 지나 전환·글자 나타남이 끝난 화면(최대 1초, 짧은 장면은 가운데). */
export const scenePeek=(scenes:Pick<VideoScene,'seconds'>[],i:number)=>sceneStarts(scenes)[i]+Math.min(1,scenes[i].seconds/2);

/** 전체 시각 t가 몇 번째 장면의 몇 초인가. 끝(t=총 길이)은 마지막 장면의 끝이다. */
export function locate(scenes:Pick<VideoScene,'seconds'>[],t:number){
 const starts=sceneStarts(scenes);
 for(let i=scenes.length-1;i>=0;i--)if(t>=starts[i]||i===0)return {index:i,local:clamp(t-starts[i],0,scenes[i].seconds)};
 return {index:0,local:0};
}

/** 렌더 클립 길이: 크로스페이드면 마지막을 뺀 장면이 겹치는 만큼 더 이어진다. 움직임은 이 길이에 걸쳐 진행된다. */
export const sceneSpan=(doc:Pick<VideoDoc,'transition'|'scenes'>,i:number)=>doc.scenes[i].seconds+(doc.transition==='crossfade'&&i<doc.scenes.length-1?TRANSITION_SECONDS:0);

/** 시각 t에 보이는 장면(아래부터). 크로스페이드 0.3초 동안은 앞 장면이 계속 흐르고 다음 장면이 위에서 나타난다. */
export function visibleScenes(doc:Pick<VideoDoc,'transition'|'scenes'>,t:number):{index:number;local:number;opacity:number}[]{
 const {index,local}=locate(doc.scenes,t),starts=sceneStarts(doc.scenes);
 if(doc.transition==='crossfade'&&index>0&&local<TRANSITION_SECONDS)return [{index:index-1,local:t-starts[index-1],opacity:1},{index,local,opacity:local/TRANSITION_SECONDS}];
 return [{index,local,opacity:1}];
}

export interface SceneEffects {
 /** 움직임 묶음(클래식은 화면 한 장 전체, 매거진은 배경·미디어)에 거는 CSS transform과 기준점. */
 transform:string;origin:string;
 /** '서서히 나타남' 움직임: 검은 바탕 위에서의 불투명도. */
 mediaOpacity:number;
 /** 매거진 글자 층 불투명도(다른 모양은 1). */
 textOpacity:number;
 /** '부드럽게' 전환: 화면 전체(자막 포함) 위 검은 덮개의 불투명도. */
 dim:number;
}
export function sceneEffects(doc:Pick<VideoDoc,'transition'|'scenes'|'look'>,i:number,local:number):SceneEffects{
 const s=doc.scenes[i],dur=s.seconds,p=clamp(local/sceneSpan(doc,i)),mag=doc.look==='magazine'&&!s.card;
 let transform='none',origin='50% 50%';
 // 올린 영상 장면은 확대·밀기를 하지 않는다(렌더도 클립을 그대로 쓴다).
 if(!s.video){
  if(s.motion==='zoom')transform=`scale(${f4(1+ZOOM_AMOUNT*p)})`;
  else if(s.motion==='slide'&&mag){transform=`translate(${f4(-(SLIDE_ZOOM-1)*p*100)}%, ${f4(-(SLIDE_ZOOM-1)/2*100)}%) scale(${SLIDE_ZOOM})`;origin='0 0';}
  else if(s.motion==='slide')transform=local<SLIDE_SECONDS?`translateX(${f4((1-local/SLIDE_SECONDS)*100)}%)`:'none';
 }
 const mediaOpacity=s.motion==='fade'?clamp(local/MOTION_FADE_SECONDS):1;
 const textOpacity=mag?clamp((local-TEXT_FADE_START)/TEXT_FADE_SECONDS):1;
 let dim=0;
 if(doc.transition==='fade'){
  if(s.motion!=='fade'&&i>0&&local<TRANSITION_SECONDS)dim=1-local/TRANSITION_SECONDS;
  if(local>dur-TRANSITION_SECONDS)dim=Math.max(dim,(local-(dur-TRANSITION_SECONDS))/TRANSITION_SECONDS);
 }
 return {transform,origin,mediaOpacity,textOpacity,dim:clamp(dim)};
}

/**
 * 사진을 칸(W×H)에 놓는 자리: 칸을 1로 본 왼쪽·위·폭·높이. 렌더의 framedPhoto와 같은 셈이다
 * (꽉 채운 뒤 zoom배, (x,y) 지점이 보이게 잘라 칸 크기로 늘림).
 */
export function photoBox(iw:number,ih:number,W:number,H:number,frame?:SceneFrame){
 const f=frame??{x:.5,y:.5,zoom:1},cover=Math.max(W/iw,H/ih)*f.zoom;
 const sw=Math.min(iw,Math.round(W/cover)),sh=Math.min(ih,Math.round(H/cover));
 const left=Math.round((iw-sw)*f.x),top=Math.round((ih-sh)*f.y);
 return {x:-left/sw,y:-top/sh,w:iw/sw,h:ih/sh};
}
/** 영상: 렌더는 (W·zoom)×(H·zoom)를 덮게 키운 뒤 W×H를 (x,y) 비율 지점에서 자른다. */
export function videoBox(vw:number,vh:number,W:number,H:number,frame?:SceneFrame){
 const f=frame??{x:.5,y:.5,zoom:1},k=Math.max(W*f.zoom/vw,H*f.zoom/vh),sw=vw*k,sh=vh*k;
 return {x:-(sw-W)*f.x/W,y:-(sh-H)*f.y/H,w:sw/W,h:sh/H};
}
/** 장면 안 시각에서 원본 영상의 시각. 클립이 장면보다 짧으면 마지막 화면에서 멈춘다. */
export const videoTime=(v:NonNullable<VideoScene['video']>,local:number)=>v.start+Math.min(local*(v.speed??1),v.end-v.start-1/FPS);

/**
 * 자막이 지금 보이는가, 보이면 앞 몇 글자까지인가(undefined=전부). 타자 자막은 렌더처럼
 * 최대 8단계, 자막 시간의 60%와 초당 15자 중 짧은 쪽에 걸쳐 드러난다.
 */
export function captionReveal(c:Pick<Caption,'start'|'end'>,glyphs:number,anim:VideoDoc['captionAnim'],local:number):{visible?:number}|null{
 if(local<c.start||local>c.end)return null;
 const steps=anim==='typewriter'?Math.min(8,glyphs):1;if(steps<=1)return {};
 const reveal=Math.min((c.end-c.start)*.6,glyphs/15);
 for(let step=1;step<steps;step++)if(local<c.start+reveal*step/steps)return {visible:Math.ceil(glyphs*step/steps)};
 return {visible:glyphs};
}

/** 배경음악: 원본에서 재생할 위치와 볼륨(페이드 인·아웃 포함). 음원이 끝나면 처음부터 되풀이한다. */
export function bgmAt(b:NonNullable<VideoDoc['bgm']>,t:number,total:number,duration:number){
 const pos=b.start+t,at=duration>0&&pos>=duration?(pos-duration)%duration:pos;
 const fin=b.fadeIn>0?clamp(t/b.fadeIn):1,fout=b.fadeOut>0?clamp((total-t)/b.fadeOut):1;
 return {at,volume:clamp(b.volume*fin*fout)};
}

/** 요소가 지금 보이는가, 보이면 불투명도와 아래로 내려간 거리(화면 px). 렌더의 fade·떠오름 필터와 같은 셈. */
export function layerState(l:Pick<LayerBase,'start'|'end'|'anim'>,local:number):{opacity:number;dy:number}|null{
 if(local<l.start||local>l.end)return null;
 const p=l.anim==='none'?1:clamp((local-l.start)/LAYER_ANIM_SECONDS);
 return {opacity:p,dy:l.anim==='rise'?LAYER_RISE_PX*(1-p):0};
}
