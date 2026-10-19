'use client';
// 캔버스 조작: 뷰어 화면 위에서 요소를 눌러 고르고, 끌어 옮기고, 손잡이로 크기를 바꾸고, 두 번 눌러 글을 고친다.
// 화면 좌표(px, 확대 전)로 계산하고 문서에는 비율(0..1)로 저장한다.
import {useRef,useState} from 'react';
import s from './nle.module.css';
import type {VideoDoc,SceneLayer,TextLayer} from '@/features/video/utils/scene-doc';
import type {SceneLayers} from '@/features/video/services/layers';
import {layerState} from '@/features/video/utils/playback';
import {updateLayer} from '@/features/video/utils/timeline';
import type {Selection,SetDoc} from './types';

type Handle='move'|'nw'|'ne'|'sw'|'se'|'w'|'e'|'n'|'s';
type Rect={x:number;y:number;w:number;h:number};
const SNAP=12;

/** 요소가 화면에서 차지하는 자리(px). 글자 높이는 서버가 그린 SVG 높이(없으면 크기로 어림). */
export function layerRect(l:SceneLayer,layers:SceneLayers|null,W:number,H:number):Rect{
 const e=layers?.elements[l.id],h=l.kind==='image'?l.h*H:e&&'height' in e?e.height:l.size*l.lineHeight*1.2;
 return {x:l.x*W,y:l.y*H,w:l.w*W,h};
}

export function Canvas({doc,index,local,layers,sel,setSel,setDoc,scale,frameEl,active}:{doc:VideoDoc;index:number;local:number;layers:SceneLayers|null;sel:Selection;setSel:(s:Selection)=>void;setDoc:SetDoc;scale:number;frameEl:React.RefObject<HTMLDivElement|null>;active:boolean}){
 const scene=doc.scenes[index],W=layers?.width??1080,H=layers?.height??1920;
 const drag=useRef<{h:Handle;id:string;x0:number;y0:number;base:VideoDoc;l:SceneLayer;r:Rect;moved:boolean;pointer:number}|null>(null);
 const [guides,setGuides]=useState<{v?:number;h?:number}>({}),[editing,setEditing]=useState<{kind:'layer';id:string;text:string}|{kind:'field';field:'headline'|'body';text:string}|null>(null);
 if(!active||!scene)return null;
 const toFrame=(e:React.PointerEvent)=>{const r=frameEl.current!.getBoundingClientRect();return {x:(e.clientX-r.left)/scale,y:(e.clientY-r.top)/scale};};
 const selected=sel.kind==='layer'&&sel.i===index?sel.id:null;

 const begin=(e:React.PointerEvent,l:SceneLayer,h:Handle)=>{
  if(e.button!==0||editing)return;e.stopPropagation();(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  const p=toFrame(e);drag.current={h,id:l.id,x0:p.x,y0:p.y,base:doc,l,r:layerRect(l,layers,W,H),moved:false,pointer:e.pointerId};
  setSel({kind:'layer',i:index,id:l.id});
 };
 const move=(e:React.PointerEvent)=>{
  const d=drag.current;if(!d||d.pointer!==e.pointerId)return;const p=toFrame(e),dx=p.x-d.x0,dy=p.y-d.y0;
  if(!d.moved&&Math.hypot(dx,dy)<3)return;d.moved=true;
  const {l,r}=d,patch:Record<string,number>={};
  if(d.h==='move'){
   // 화면 가운데·안전 여백·가장자리에 붙는다.
   let x=r.x+dx,y=r.y+dy;const g:{v?:number;h?:number}={},side=Math.round(W*.075);
   const cx=x+r.w/2,cy=y+r.h/2;
   if(Math.abs(cx-W/2)<SNAP){x=W/2-r.w/2;g.v=W/2;}
   else if(Math.abs(x-side)<SNAP){x=side;g.v=side;}else if(Math.abs(x+r.w-(W-side))<SNAP){x=W-side-r.w;g.v=W-side;}
   if(Math.abs(cy-H/2)<SNAP){y=H/2-r.h/2;g.h=H/2;}
   setGuides(g);patch.x=x/W;patch.y=y/H;
  }else if(d.h==='e'||d.h==='w'){
   const w=Math.max(W*.05,d.h==='e'?r.w+dx:r.w-dx);patch.w=w/W;if(d.h==='w')patch.x=(r.x+r.w-w)/W;
  }else if(d.h==='n'||d.h==='s'){
   if(l.kind!=='image')return;const h=Math.max(H*.02,d.h==='s'?r.h+dy:r.h-dy);patch.h=h/H;if(d.h==='n')patch.y=(r.y+r.h-h)/H;
  }else{
   // 모서리: 비율대로. 글자는 글자 크기와 폭을 같이 키운다.
   // 가로·세로 중 많이 움직인 쪽(요소 크기 대비)을 따른다.
   const sx=d.h==='se'||d.h==='ne'?1:-1,sy=d.h==='se'||d.h==='sw'?1:-1,fx=sx*dx/r.w,fy=sy*dy/r.h,f=Math.max(.1,1+(Math.abs(fx)>=Math.abs(fy)?fx:fy));
   const nw=r.w*f,nh=r.h*f;
   if(l.kind==='text'){const size=Math.min(240,Math.max(16,Math.round(l.size*f)));const k=size/l.size;patch.size=size;patch.w=(r.w*k)/W;
    if(sx<0)patch.x=(r.x+r.w-r.w*k)/W;if(d.h==='nw'||d.h==='ne')patch.y=(r.y+r.h-r.h*k)/H;}
   else{patch.w=nw/W;patch.h=nh/H;if(sx<0)patch.x=(r.x+r.w-nw)/W;if(d.h==='nw'||d.h==='ne')patch.y=(r.y+r.h-nh)/H;}
  }
  for(const k of Object.keys(patch))patch[k]=Math.round(patch[k]*10000)/10000;
  setDoc(updateLayer(d.base,index,d.id,patch),'요소 옮기기');
 };
 const end=(e:React.PointerEvent)=>{const d=drag.current;if(!d||d.pointer!==e.pointerId)return;drag.current=null;setGuides({});};
 const handlers={onPointerMove:move,onPointerUp:end,onPointerCancel:end};

 const commit=()=>{if(!editing)return;const t=editing.text;
  if(editing.kind==='layer'){if(t.trim())setDoc(updateLayer(doc,index,editing.id,{text:t}),'요소 글');}
  else setDoc({...doc,scenes:doc.scenes.map((x,k)=>k===index?{...x,[editing.field]:t}:x)},'화면 글');
  setEditing(null);};
 const editBox=(r:Rect,style:{size:number;weight:number;align:string;lineHeight:number;color:string})=>
  <textarea className={s.inlineEdit} autoFocus onFocus={e=>e.currentTarget.select()} value={editing!.text} aria-label="글 고치기" onChange={e=>setEditing({...editing!,text:e.target.value})} onBlur={commit}
   onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')setEditing(null);if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))commit();}}
   onPointerDown={e=>e.stopPropagation()}
   style={{left:r.x,top:r.y,width:r.w,minHeight:r.h,fontSize:style.size,fontWeight:style.weight,textAlign:style.align as 'left',lineHeight:style.lineHeight,color:style.color}}/>;

 const visible=(scene.layers??[]).filter(l=>layerState(l,local));
 const boxes=layers?.boxes??[];
 return <div className={s.canvas} style={{'--k':1/scale} as React.CSSProperties} onPointerDown={e=>{if(e.target===e.currentTarget&&!editing)setSel({kind:'scene',i:index});}}>
  {/* 템플릿 제목·본문: 눌러 고르고 두 번 눌러 그 자리에서 고친다. */}
  {boxes.map(b=>{const on=sel.kind==='text'&&sel.i===index&&sel.field===b.field,ed=editing?.kind==='field'&&editing.field===b.field;
   return ed?<div key={b.field}>{editBox(b,b)}</div>:<div key={b.field} className={s.hit} data-selected={on||undefined} data-kind="template" style={{left:b.x,top:b.y,width:b.w,height:b.h}}
    onPointerDown={e=>{e.stopPropagation();setSel({kind:'text',i:index,field:b.field});}} onDoubleClick={()=>setEditing({kind:'field',field:b.field,text:scene[b.field]})}
    title={b.field==='headline'?'화면 제목 (두 번 눌러 고치기)':'화면 본문 (두 번 눌러 고치기)'}/>;})}
  {visible.map(l=>{const r=layerRect(l,layers,W,H),on=selected===l.id,ed=editing?.kind==='layer'&&editing.id===l.id;
   if(ed&&l.kind==='text')return <div key={l.id}>{editBox(r,l)}</div>;
   return <div key={l.id} className={s.hit} data-selected={on||undefined} style={{left:r.x,top:r.y,width:r.w,height:r.h}}
    onPointerDown={e=>begin(e,l,'move')} {...handlers} onDoubleClick={()=>{if(l.kind==='text')setEditing({kind:'layer',id:l.id,text:(l as TextLayer).text});}}>
    {on&&(['w','e',...(l.kind==='image'?['n','s']:[]),'nw','ne','sw','se'] as Handle[]).map(h=>
     <span key={h} className={s.handle} data-h={h} onPointerDown={e=>begin(e,l,h)} {...handlers}/>)}
   </div>;})}
  {guides.v!==undefined&&<div className={s.guideV} style={{left:guides.v}}/>}
  {guides.h!==undefined&&<div className={s.guideH} style={{top:guides.h}}/>}
 </div>;
}
