'use client';
// AI로 숏폼·롱폼 만들기(회의 10/20, 교수님 Rita-agent Cardnews-shorts 흐름, 10/27 롱폼 추가):
// ① 숏폼/롱폼·주제·보는 사람·자료·장 수 → ② AI 대본(잘 된 영상의 특징대로, 고치기 가능, 확인 필요 사실 주황) → ③ 영상 문서 만들기 → ④ 장면 그림 한 번에(동의 한 번) → 편집기.
import React,{useEffect,useState} from 'react';
import s from './editor.module.css';
import {api} from './app';
import {SHORTS_MIN_SCENES,SHORTS_MAX_SCENES,LONG_MIN_SCENES,LONG_MAX_SCENES,shortsSeconds,titleLines,type ShortsScript} from '../utils/shorts-script';
import {SHORT_MAX_SECONDS} from '../utils/scene-doc';
import {useTextAi,textAiOff} from '@/hooks/use-text-ai';

type ImageState={enabled:boolean;simulation:boolean;unitCapKRW:number|null;used:number;limit:number;reason:string};
type Created={doc:{meta:{id:string;version:number};doc:{scenes:{image?:string}[]}&Record<string,unknown>}};

export function ShortsMaker({clientId,busy,onOpen}:{clientId:string;busy:boolean;onOpen:(id:string)=>void}){
 const [kind,setKind]=useState<'short'|'long'>('short'),[topic,setTopic]=useState(''),[audience,setAudience]=useState(''),[material,setMaterial]=useState(''),[count,setCount]=useState(5);
 const [script,setScript]=useState<ShortsScript|null>(null),[fix,setFix]=useState(''),[work,setWork]=useState(''),[error,setError]=useState(''),[note,setNote]=useState('');
 const aiOff=textAiOff(useTextAi());
 const [img,setImg]=useState<ImageState|null>(null),[agree,setAgree]=useState(false),[withImages,setWithImages]=useState(true),[second,setSecond]=useState(true);
 useEffect(()=>{fetch('/api/cora/ai-image',{cache:'no-store'}).then(r=>r.json()).then(v=>{if(!v.error)setImg(v);}).catch(()=>{});},[]);
 const long=kind==='long',[minN,maxN]=long?[LONG_MIN_SCENES,LONG_MAX_SCENES]:[SHORTS_MIN_SCENES,SHORTS_MAX_SCENES];
 const seconds=script?shortsSeconds(script):0,tooLong=!long&&seconds>SHORT_MAX_SECONDS,left=img?Math.max(0,img.limit-img.used):0;
 const useSecond=second&&withImages,need=script?script.scenes.length*(useSecond?2:1):0;
 async function step(label:string,f:()=>Promise<void>){setWork(label);setError('');try{await f();}catch(e){setError((e as Error).message);}finally{setWork('');}}
 const write=(instruction?:string)=>step(instruction?'대본 고치는 중…':'대본 쓰는 중…',async()=>{
  const v=await api<{script:ShortsScript;sample:boolean;tooLong:boolean}>('/api/cora/video-editor',{action:'shorts-script',kind,topic,audience,material,count,...(clientId?{clientId}:{}),...(instruction&&script?{previous:script,instruction}:{})});
  setScript(v.script);setFix('');setNote(v.sample?'이 서버는 AI가 꺼져 있어 자료 문장으로 만든 예시 대본이에요(비용 없음). 데모 서버에서는 AI가 대본을 써요.':'AI가 대본을 썼어요(AI 1회). 확인 필요 사실을 보고 고쳐 주세요.');});
 const patch=(i:number,narration:string)=>setScript(x=>x&&{...x,scenes:x.scenes.map((sc,k)=>k===i?{...sc,narration}:sc)});
 const make=()=>step('영상 만드는 중…',async()=>{
  const c=await api<Created>('/api/cora/video-editor',{action:'shorts-create',script,...(clientId?{clientId}:{})});
  if(withImages&&img?.enabled&&script){
   const doc=structuredClone(c.doc.doc);let made=0;
   // 첫 그림을 모든 장면에 먼저 만들고, 두 번째 그림(가까이 본 장면)은 그다음에 만든다(장 수가 모자라면 첫 그림이 우선).
   const jobs=[...script.scenes.map((sc,i)=>({i,second:false,prompt:sc.imagePrompt})),...(useSecond?script.scenes.map((sc,i)=>({i,second:true,prompt:sc.imagePrompt2||sc.imagePrompt})):[])];
   for(const [n,j] of jobs.entries()){
    if(made>=left)break;setWork(`장면 그림 ${n+1}/${jobs.length} 만드는 중…`);
    const desc=(j.prompt||script.title.replace(/\s*\/\s*/,' ')).slice(0,300);
    try{const r=await api<{image:string}>('/api/cora/ai-image',{target:'video',clientId:clientId||null,description:desc,style:script.visualStyle,ratio:long?'16:9':'9:16',confirm:agree});
     const sc=doc.scenes[j.i] as {image?:string;image2?:string;background?:string};if(j.second)sc.image2=r.image;else{sc.image=r.image;delete sc.background;}made++;}
    catch(e){setError(`${j.i+1}번 장면 ${j.second?'두 번째 ':''}그림을 만들지 못했어요: ${(e as Error).message} 편집기에서 다시 만들 수 있어요.`);break;}
   }
   if(made)await api('/api/cora/video-editor',{action:'save',id:c.doc.meta.id,expectedVersion:c.doc.meta.version,doc,note:`AI 장면 그림 ${made}장`});
  }
  onOpen(c.doc.meta.id);});
 const disabled=busy||!!work;
 return <section className={s.panel} aria-label="AI로 숏폼·롱폼 만들기">
  <h2>✦ AI로 {long?'롱폼':'숏폼'} 만들기</h2>
  <div className={s.row} role="radiogroup" aria-label="영상 길이">{(['short','long'] as const).map(k=><button key={k} type="button" role="radio" aria-checked={kind===k} className={`${s.btn} ${kind===k?s.primary:''}`} disabled={disabled}
   onClick={()=>{if(k===kind)return;setKind(k);setScript(null);setNote('');setCount(k==='long'?8:5);}}>{k==='short'?'숏폼 (9:16 · 1분까지)':'롱폼 (16:9 · 챕터)'}</button>)}</div>
  <p className={s.muted}>{long?'주제와 자료를 넣으면 AI가 제목·챕터·장면별 내레이션·장면 그림 설명을 써요. 길이 제한은 없고, 첫 30초에 무엇을 얻는지 말하고 3개 이상 챕터로 나눠요.':`주제와 자료를 넣으면 AI가 위 고정 제목·장면별 내레이션·장면 그림 설명을 써요. 숏폼은 15~45초가 기본이고 ${SHORT_MAX_SECONDS}초까지예요.`} 잘 된 {long?'롱폼':'숏폼'}의 특징을 따라 써요.</p>
  <div className={s.grid}>
   <label className={s.field}>주제<input value={topic} maxLength={200} disabled={disabled} onChange={e=>setTopic(e.target.value)} placeholder="예: 가을 신메뉴 라떼를 알리는 30초 영상"/></label>
   <label className={s.field}>보는 사람(선택)<input value={audience} maxLength={200} disabled={disabled} onChange={e=>setAudience(e.target.value)} placeholder="예: 퇴근길 직장인"/></label>
   <label className={s.field}>장 수<select value={count} disabled={disabled} onChange={e=>setCount(Number(e.target.value))}>{Array.from({length:maxN-minN+1},(_,i)=>i+minN).map(n=><option key={n} value={n}>{n}장</option>)}</select></label>
  </div>
  <label className={s.field}>참고 자료(선택) · 이 안의 사실만 써요<textarea rows={4} maxLength={20000} value={material} disabled={disabled} onChange={e=>setMaterial(e.target.value)} placeholder="메뉴·가격·시간 같은 사실을 붙여 넣으면 AI가 그 안에서만 써요."/></label>
  <div className={s.row}><button type="button" className={`${s.btn} ${s.primary}`} disabled={disabled||Array.from(topic.trim()).length<4} onClick={()=>void write()}>{work.startsWith('대본')?work:aiOff?(script?'예시 대본 새로 만들기':'예시 대본 만들기 · 무료'):script?'대본 새로 쓰기 · AI 1회':'대본 만들기 · AI 1회'}</button>
   {Array.from(topic.trim()).length<4&&<span className={s.muted}>주제를 네 글자 이상 적으면 켜져요.</span>}</div>
  {aiOff&&!note&&<p className={s.muted} role="note">이 서버는 AI 글쓰기가 꺼져 있어, 자료 문장으로 예시 대본을 만들어요(비용 없음). AI 대본은 데모 서버에서 써 주세요.</p>}
  {note&&<p className={s.muted} role="status">{note}</p>}
  {error&&<p role="alert" className={s.danger}>{error}</p>}
  {script&&<div className={s.panel}>
   <h3>대본 · 약 {seconds}초{tooLong&&<span className={s.danger}> · {SHORT_MAX_SECONDS}초를 넘어요</span>}</h3>
   <p><b>{long?'제목':'위 고정 제목'}</b>: {titleLines(script.title).map((l,i)=><span key={i} style={{color:i===0?'#b8860b':undefined,marginRight:8}}>{l}</span>)}</p>
   <ol style={{display:'grid',gap:8,paddingLeft:20}}>{script.scenes.map((sc,i)=><li key={i}>{sc.chapter&&<b style={{display:'block'}}>챕터 · {sc.chapter}</b>}<textarea aria-label={`${i+1}장 내레이션`} rows={long?4:2} maxLength={long?400:200} value={sc.narration} disabled={disabled} onChange={e=>patch(i,e.target.value)} style={{width:'100%'}}/><small className={s.muted}>그림: {sc.imagePrompt||'(설명 없음)'} · *별표* 단어는 자막에서 노랑</small></li>)}</ol>
   {script.facts.length>0&&<div><b>대본 속 숫자·사실 확인</b><p className={s.muted}>대본에 쓴 숫자와 사실이 넣어 준 참고 자료에 있는지 AI가 표시했어요. 주황색은 자료에 없는 것이라 올리기 전에 직접 확인해 주세요.</p><ul>{script.facts.map((f,i)=><li key={i} style={{color:f.inMaterial?undefined:'#c25e00'}}><b>{f.inMaterial?'자료에 있음':'자료에 없음 · 직접 확인해 주세요'}</b> · {f.claim}{f.note?` — 어디서 확인할지: ${f.note.replace(/^확인 필요\s*[:：]\s*/,'')}`:''}</li>)}</ul></div>}
   <label className={s.field}>이 대본 고치기<textarea rows={2} maxLength={2000} value={fix} disabled={disabled} onChange={e=>setFix(e.target.value)} placeholder="예: 2장을 더 짧게, 마지막 장은 예약 안내로"/></label>
   <div className={s.row}><button type="button" className={s.btn} disabled={disabled||!fix.trim()||!!aiOff} title={aiOff??undefined} onClick={()=>void write(fix)}>고친 점 반영하기 · AI 1회</button></div>
   <div className={s.panel}>
    <label style={{display:'flex',gap:6,alignItems:'center'}}><input type="checkbox" style={{width:'auto'}} checked={withImages} disabled={disabled||!img?.enabled} onChange={e=>setWithImages(e.target.checked)}/>장면 그림도 AI로 만들기</label>
    <label style={{display:'flex',gap:6,alignItems:'center'}}><input type="checkbox" style={{width:'auto'}} checked={second} disabled={disabled||!withImages||!img?.enabled} onChange={e=>setSecond(e.target.checked)}/>장면마다 2장(가까이 본 그림까지, {long?'긴 장면에도 화면이 바뀌어요':'2~3초마다 화면이 바뀌어요'}) · 모두 {need}장</label>
    {img?.enabled&&need>left&&<p className={s.muted}>오늘 남은 {left}장까지만 만들고, 나머지는 편집기에서 만들 수 있어요(첫 그림부터 채워요).</p>}
    <p className={s.muted}>{!img?'그림 설정을 확인하는 중…':!img.enabled?`지금은 AI 그림을 만들 수 없어요: ${img.reason}`:img.simulation?`무료 시험 그림으로 만들어요 · 오늘 ${left}장 남음`:`실제 AI 그림 · 장당 최대 ${img.unitCapKRW?.toLocaleString('ko-KR')}원 · 오늘 ${left}장 남음`}</p>
    {withImages&&img?.enabled&&!img.simulation&&<label style={{display:'flex',gap:6,alignItems:'center'}}><input type="checkbox" style={{width:'auto'}} checked={agree} onChange={e=>setAgree(e.target.checked)}/>그림 {Math.min(need,left)}장 비용(장당 최대 {img.unitCapKRW?.toLocaleString('ko-KR')}원)에 동의해요</label>}
    <div className={s.row}><button type="button" className={`${s.btn} ${s.primary}`} disabled={disabled||tooLong||(withImages&&!!img?.enabled&&!img.simulation&&!agree)} onClick={()=>void make()}>{work&&!work.startsWith('대본')?work:`이 대본으로 ${long?'롱폼':'숏폼'} 만들기`}</button>
     {tooLong&&<span className={s.danger}>{SHORT_MAX_SECONDS}초를 넘어요. 장을 줄이거나 내레이션을 짧게 고쳐 주세요.</span>}</div>
   </div>
  </div>}
 </section>;
}
