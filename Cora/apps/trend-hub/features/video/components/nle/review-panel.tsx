'use client';
// 검수 패널: 편집 중인 문서를 바로 검사하고(저장 안 해도 됨, AI·비용 없음), 기계적으로 고칠 것은 한 번에 고친다.
// 글을 다시 써야 하는 것은 'AI로 수정'에 요청을 채워 넘긴다(AI 1회는 사용자가 누를 때만).
import {useEffect,useMemo,useState} from 'react';
import s from './nle.module.css';
import type {VideoDoc} from '@/features/video/utils/scene-doc';
import {REVIEW_AREAS,applyAllReviewFixes,applyReviewFix,reviewVideo} from '@/features/video/utils/review';
import type {Selection,SetDoc} from './types';

// 사진 밝기(0..1)는 한 번 잰 값을 다시 쓴다. 사진 글자열이 그대로 키다.
const measured=new Map<string,number>();
function luminance(src:string):Promise<number|null>{
 const hit=measured.get(src);if(hit!==undefined)return Promise.resolve(hit);
 return new Promise(resolve=>{const img=new Image();img.onload=()=>{try{const c=document.createElement('canvas');c.width=c.height=16;const g=c.getContext('2d')!;g.drawImage(img,0,0,16,16);
  const d=g.getImageData(0,0,16,16).data;let n=0;for(let i=0;i<d.length;i+=4)n+=(.2126*d[i]+.7152*d[i+1]+.0722*d[i+2])/255;const v=n/(d.length/4);measured.set(src,v);resolve(v);}catch{resolve(null);}};
  img.onerror=()=>resolve(null);img.src=src;});
}
const hexLum=(h:string)=>{const n=parseInt(h.slice(1),16);return (.2126*(n>>16&255)+.7152*(n>>8&255)+.0722*(n&255))/255;};

export function useSceneBrightness(doc:VideoDoc){
 const key=doc.scenes.map(x=>(x.image?x.image.length+':'+x.image.slice(-24):'')+(x.background??'')).join('|');
 const [b,setB]=useState<(number|null)[]>([]);
 useEffect(()=>{let live=true;
  void Promise.all(doc.scenes.map(x=>x.image?luminance(x.image):Promise.resolve(x.background?hexLum(x.background):null))).then(v=>{if(live)setB(v);});
  return()=>{live=false;};
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[key]);
 return b;
}

export function ReviewPanel({doc,setDoc,setSel,notify}:{doc:VideoDoc;setDoc:SetDoc;setSel:(s:Selection)=>void;notify:(m:string)=>void}){
 const brightness=useSceneBrightness(doc);
 const findings=useMemo(()=>reviewVideo(doc,brightness),[doc,brightness]);
 const fixable=findings.filter(f=>f.fix&&f.fix.kind!=='to-long').length,must=findings.filter(f=>f.level==='must').length;
 return <div className={s.insp}>
  <header className={s.inspHead}><button type="button" className={s.back} onClick={()=>setSel({kind:'doc'})} aria-label="영상 전체 설정으로">‹</button>
   <div><h2>✓ 검수</h2><p>{doc.format==='short'?'숏폼: 첫 1~2초, 이음, 자막, 소리, 1분 길이를 봐요.':'영상: 첫 장면, 이음, 자막, 소리, 그림 빈 곳을 봐요.'}</p></div></header>
  <section>
   {!findings.length?<p className={s.ok}>고칠 곳을 찾지 못했어요. 미리 렌더로 소리까지 확인해 보세요.</p>:<>
    <p className={s.aiLead}>{must?`꼭 고칠 것 ${must}곳`:'꼭 고칠 것은 없어요'} · 고치면 좋은 것 {findings.length-must}곳</p>
    {fixable>0&&<button type="button" className={`${s.btn} ${s.primary}`} onClick={()=>{const r=applyAllReviewFixes(doc,findings);setDoc(r.doc,'검수 자동 수정');notify(`${r.count}곳을 고쳤어요. ⌘Z로 되돌릴 수 있어요.`);}}>바로 고칠 수 있는 {fixable}곳 모두 고치기</button>}
    <p className={s.note}>바로 고치기는 AI를 쓰지 않아요. 글을 다시 써야 하는 곳은 &lsquo;AI로 고치기&rsquo;로 요청을 채워 드려요(누르면 AI 1회).</p>
   </>}
  </section>
  {findings.length>0&&<section aria-label="검수 결과"><ul className={s.files}>{findings.map(f=><li key={f.id}>
   <div><b className={f.level==='must'?s.danger:undefined}>{f.level==='must'?'꼭 · ':''}{REVIEW_AREAS[f.area]}{f.scene!==null?` · ${f.scene+1}번 장면`:''}</b><small>{f.message}</small></div>
   <div className={s.row} style={{flexDirection:'column',alignItems:'stretch'}}>
    {f.fix&&<button type="button" className={s.btn} onClick={()=>{setDoc(applyReviewFix(doc,f.fix!),'검수 수정');notify(`${f.fixLabel}: 고쳤어요.`);}}>{f.fixLabel}</button>}
    {f.ai&&<button type="button" className={s.aiBtn} onClick={()=>setSel({kind:'ai',preset:{scene:f.ai!.scene,text:f.ai!.instruction}})}>✦ AI로 고치기</button>}
    {f.scene!==null&&<button type="button" className={s.btn} onClick={()=>setSel({kind:'scene',i:f.scene!})}>장면 보기</button>}
   </div>
  </li>)}</ul></section>}
 </div>;
}
