'use client';
import {useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {CARD_FONTS,type CardFont,type Draft,type Layer,type Slide} from '@/lib/cora/model';
import {applyCardFont,moveLayerBy,updateLayer,orderedLayers} from '@/lib/cora/editor/layers';
import {fontFaceCss} from '@/lib/cora/card-fonts-browser';

/** Page @font-face for the bundled card fonts so the preview shows the same fonts as the PNG (D04). */
export function CardFontFaces(){return <style>{fontFaceCss()}</style>;}

/** D119/D64: character count against the recommended limit; over the limit warns in orange, never blocks. */
export function CharCount({value,max}:{value:string;max:number}){
 const n=Array.from(value).length,over=n>max;
 return <small aria-live="polite" style={{display:'block',textAlign:'right',fontSize:12,color:over?'#b35c00':'#5d6f66',fontWeight:over?600:400}}>{n}/{max}자{over?' · 권장 길이를 넘으면 글자가 작아질 수 있어요':''}</small>;
}

/** D04/D120: bundled fonts only, applied to this card or every card. Each name is shown in its own font. */
export function CardFontPicker({draft,selected,disabled,onChange}:{draft:Draft;selected:number;disabled:boolean;onChange:(d:Draft)=>void}){
 const [scope,setScope]=useState<'card'|'all'>('all');
 const current=scope==='card'?draft.slides[selected]?.style?.font??draft.design?.font??'sans':draft.design?.font??'sans';
 return <fieldset style={{border:0,padding:0,margin:0,display:'grid',gap:6}} disabled={disabled}><legend style={{fontSize:13}}>글꼴</legend>
  <div style={{display:'flex',gap:12,fontSize:13}}>{(['card','all'] as const).map(v=><label key={v} style={{display:'flex',gap:4,alignItems:'center'}}><input type="radio" name="card-font-scope" checked={scope===v} onChange={()=>setScope(v)}/>{v==='card'?`이 카드만 (${selected+1}번)`:'전체 카드'}</label>)}</div>
  <select aria-label="서체" value={current} onChange={e=>onChange(applyCardFont(draft,e.target.value as CardFont,scope==='card'?{card:selected}:{all:true}))}>
   {CARD_FONTS.map(f=><option key={f.id} value={f.id} style={{fontFamily:f.family}}>{f.label} · 점심시간, 오늘도 짧죠</option>)}
  </select></fieldset>;
}

/** F020: card count when building from material — automatic (one card per paragraph) or a set number. */
export function CardCountPicker({value,onChange}:{value:'auto'|number;onChange:(v:'auto'|number)=>void}){
 return <label style={{display:'flex',gap:8,alignItems:'center',fontSize:14}}>카드 장수<select aria-label="카드 장수" value={String(value)} onChange={e=>onChange(e.target.value==='auto'?'auto':Number(e.target.value))}>
  <option value="auto">자동 (자료 문단 수대로)</option>{Array.from({length:10},(_,i)=>i+3).map(n=><option key={n} value={n}>{n}장 (표지·마무리 포함)</option>)}</select></label>;
}

type Preview={url:string;height:number;regions:{headline:{x:number;y:number;w:number;h:number};body:{x:number;y:number;w:number;h:number}}};
/**
 * D63/F023: the card preview. Clicking the title or body focuses its input; elements can be dragged to move
 * (a group moves together) and resized from the corner handle. Locked and hidden elements are not handles.
 */
export function CardCanvas({preview,slide,disabled,onLayers}:{preview:Preview;slide:Slide;disabled:boolean;onLayers:(s:Slide)=>void}){
 const box=useRef<HTMLDivElement>(null),[drag,setDrag]=useState<{id:string;mode:'move'|'size';x:number;y:number;dx:number;dy:number}|null>(null),[error,setError]=useState('');
 const pct=(n:number,of:number)=>`${n/of*100}%`;
 const scale=()=>1080/(box.current?.clientWidth||1080);
 const focus=(label:string)=>{const el=document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);el?.focus();el?.scrollIntoView({block:'center',behavior:'smooth'});};
 const start=(e:ReactPointerEvent,l:Layer,mode:'move'|'size')=>{if(disabled||l.locked)return;e.preventDefault();e.stopPropagation();(e.target as Element).setPointerCapture?.(e.pointerId);setDrag({id:l.id,mode,x:e.clientX,y:e.clientY,dx:0,dy:0});};
 const moveTo=(e:ReactPointerEvent)=>{if(!drag)return;setDrag({...drag,dx:(e.clientX-drag.x)*scale(),dy:(e.clientY-drag.y)*scale()});};
 const end=()=>{if(!drag)return;const {id,mode,dx,dy}=drag;setDrag(null);if(Math.abs(dx)<1&&Math.abs(dy)<1)return;
  try{const l=slide.layers!.find(x=>x.id===id)!;onLayers(mode==='move'?moveLayerBy(slide,id,Math.round(dx),Math.round(dy)):updateLayer(slide,id,{w:Math.max(10,Math.round(l.w+dx)),h:Math.max(10,Math.round(l.h+dy))}));setError('');}catch(x){setError((x as Error).message);}};
 const layers=orderedLayers(slide).filter(l=>!l.hidden);
 const group=(l:Layer)=>drag&&(l.id===drag.id||(l.groupId&&l.groupId===slide.layers?.find(x=>x.id===drag.id)?.groupId));
 return <div>
  <div ref={box} style={{position:'relative',touchAction:'none'}} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={()=>setDrag(null)}>
   {/* eslint-disable-next-line @next/next/no-img-element */}
   <img src={preview.url} alt="선택한 카드 전체 미리보기" style={{display:'block',width:'100%',height:'auto'}}/>
   {(['headline','body'] as const).map(k=>{const r=preview.regions[k];return <button key={k} type="button" aria-label={k==='headline'?'카드 제목 고치기':'카드 본문 고치기'} title={k==='headline'?'제목 고치기':'본문 고치기'} onClick={()=>focus(k==='headline'?'카드 제목':'카드 본문')}
    style={{position:'absolute',left:pct(r.x,1080),top:pct(r.y,preview.height),width:pct(r.w,1080),height:pct(r.h,preview.height),background:'transparent',border:'1px dashed transparent',cursor:'text'}} onMouseEnter={e=>(e.currentTarget.style.borderColor='#205b4a88')} onMouseLeave={e=>(e.currentTarget.style.borderColor='transparent')}/>;})}
   {layers.map(l=>{const moving=group(l),dx=moving&&drag?.mode==='move'?drag.dx:0,dy=moving&&drag?.mode==='move'?drag.dy:0,dw=drag?.id===l.id&&drag.mode==='size'?drag.dx:0,dh=drag?.id===l.id&&drag.mode==='size'?drag.dy:0;
    return <div key={l.id} role="button" tabIndex={0} aria-label={`요소 옮기기: ${l.type==='text'?(l.text??'').slice(0,20):l.type}`} onPointerDown={e=>start(e,l,'move')}
     style={{position:'absolute',left:pct(l.x+dx,1080),top:pct(l.y+dy,preview.height),width:pct(Math.max(10,l.w+dw),1080),height:pct(Math.max(10,l.h+dh),preview.height),outline:`1px ${l.locked?'dotted #999':'solid #205b4a'}`,cursor:l.locked?'not-allowed':'move',transform:l.rotation?`rotate(${l.rotation}deg)`:undefined}}>
     {!l.locked&&<span aria-label="크기 조절" role="button" onPointerDown={e=>start(e,l,'size')} style={{position:'absolute',right:-6,bottom:-6,width:12,height:12,background:'#205b4a',borderRadius:2,cursor:'nwse-resize'}}/>}
    </div>;})}
  </div>
  <small style={{color:'#5d6f66'}}>카드 위 제목·본문을 누르면 오른쪽 입력칸으로 갑니다. 요소는 끌어서 옮기고 모서리로 크기를 바꿉니다. 묶은 요소는 함께 움직입니다.</small>
  {error&&<p role="alert" style={{color:'#a33',margin:0}}>{error}</p>}
 </div>;
}
