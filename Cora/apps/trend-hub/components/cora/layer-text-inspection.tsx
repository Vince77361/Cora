'use client';
import {useEffect,useRef,useState} from 'react';
import type {Layer,Slide} from '@/lib/cora/model';
import {measureLayerText,type LayerTextMeasurement} from '@/lib/cora/editor/layer-text-measure';

export function LayerTextInspection({svg,layer,slide,scopeKey,disabled}:{svg:string;layer:Layer;slide:Slide;scopeKey:string;disabled:boolean}) {
  const context=useRef({svg,layer,slide,scopeKey,disabled}),controller=useRef<AbortController|null>(null),generation=useRef(0);
  const [state,setState]=useState<{svg:string;layer:Layer;slide:Slide;scopeKey:string;generation:number;busy?:boolean;result?:LayerTextMeasurement;error?:string}|null>(null);
  if(context.current.svg!==svg||context.current.layer!==layer||context.current.slide!==slide||context.current.scopeKey!==scopeKey||context.current.disabled!==disabled){generation.current++;controller.current?.abort();}
  context.current={svg,layer,slide,scopeKey,disabled};
  useEffect(()=>()=>{controller.current?.abort();controller.current=null;},[]);
  const shown=state?.generation===generation.current&&state.svg===svg&&state.layer===layer&&state.slide===slide&&state.scopeKey===scopeKey&&!disabled?state:null;
  async function inspect(){
    if(disabled||controller.current)return;
    const token=new AbortController();controller.current=token;
    const key={svg,layer,slide,scopeKey,generation:generation.current};
    const current=()=>controller.current===token&&!token.signal.aborted&&!context.current.disabled&&generation.current===key.generation&&context.current.svg===svg&&context.current.layer===layer&&context.current.slide===slide&&context.current.scopeKey===scopeKey;
    setState({...key,busy:true});
    try {const result=await measureLayerText(svg,layer,slide.layers??[],token.signal,current);if(result&&current())setState({...key,result});}
    catch(e){if(current())setState({...key,error:e instanceof Error?e.message:'글자 영역을 확인하지 못했습니다.'});}
    finally {if(controller.current===token)controller.current=null;}
  }
  const r=shown?.result;
  return <div style={{display:'grid',gap:6}}>
    <button type="button" disabled={disabled||!!shown?.busy} onClick={()=>void inspect()}>현재 글자 영역 확인</button>
    {shown?.busy&&<p role="status">글자 영역을 확인하고 있습니다.</p>}
    {shown?.error&&<p role="alert">{shown.error}</p>}
    {r&&<div role="status" aria-label="현재 글자 영역 결과">
      {!r.visible?<p>숨김·투명·빈 문구는 화면에 보이지 않습니다.</p>:<>
        <p>브라우저 SVG 글자 영역: {r.bounds.width.toFixed(1)} × {r.bounds.height.toFixed(1)}px · 상자 {layer.w} × {layer.h}px</p>
        <p>{r.boxOverflow?'글자 영역이 상자 경계를 넘습니다. 너비·높이·크기를 확인하세요.':'글자 영역은 상자 경계 안에 있습니다.'}</p>
        <p>{r.canvasOverflow?'회전한 글자 영역이 캔버스 경계를 넘습니다. 위치·회전을 확인하세요.':'회전한 글자 영역은 캔버스 경계 안에 있습니다.'}</p>
        <p>{r.overlapIds.length?`다른 요소 ${r.overlapIds.length}개의 영역과 겹칠 수 있습니다. 미리보기에서 사진·도형·문구를 확인하세요.`:'다른 추가 요소 영역과의 겹침은 없습니다.'}</p>
      </>}
    </div>}
    <small>현재 브라우저 서체의 SVG 영역입니다. 겹침은 사각 영역 참고이며 사진 내용·본문·실제 가림·서버 서체·글리프 품질 검사는 아닙니다. 편집하면 다시 확인하세요.</small>
  </div>;
}
