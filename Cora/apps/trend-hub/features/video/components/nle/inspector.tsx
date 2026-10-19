'use client';
// 속성 패널: 고른 것(영상 전체·장면·자막·음악)의 설정만 보여 준다.
import {useState} from 'react';
import s from './nle.module.css';
import type {VideoDoc,VideoScene} from '@/features/video/utils/scene-doc';
import {captionsFromText} from '@/features/video/utils/scene-doc';
import {countWord,replaceWord,swapPhoto,setTextStyle,chartToText,chartFromText} from '@/features/video/utils/editing';
import {resizeCaption,removeCaption,timingLocked,resizeScene} from '@/features/video/utils/timeline';
import {resizeImage,uploadVideo} from '@/features/video/utils/upload';
import {OPENAI_VOICES,type OpenAiVoice} from '@/features/video/utils/voices';
import type {FontId} from '@/features/video/render/text-outline';
import {SpeedSelect,FrameAndColor,SfxControl} from '../pro-controls';
import {Counter} from '../template-picker';
import type {AudioItem,Selection,SetDoc} from './types';

const MOTIONS:[VideoScene['motion'],string][]=[['none','없음'],['fade','서서히'],['zoom','다가감'],['slide','밀려옴']];
const PRESETS:[VideoDoc['captionStyle'],string][]=[['basic','기본 흰 글자 + 검은 상자'],['yellow','노란 강조'],['brand-box','브랜드색 상자'],['top-small','상단 작은 자막']];
const FONTS:[FontId,string][]=[['pretendard','프리텐다드'],['noto-sans-kr','Noto Sans KR']];

function Seg<T extends string>({label,value,options,onChange}:{label:string;value:T;options:[T,string][];onChange:(v:T)=>void}){
 return <div className={s.field}><span>{label}</span><div className={s.seg} role="radiogroup" aria-label={label}>{options.map(([v,l])=><button key={v} type="button" role="radio" aria-checked={value===v} onClick={()=>onChange(v)}>{l}</button>)}</div></div>;
}
const F=({label,children,hint}:{label:string;children:React.ReactNode;hint?:React.ReactNode})=><label className={s.field}><span>{label}</span>{children}{hint}</label>;

export interface InspectorProps {doc:VideoDoc;setDoc:SetDoc;sel:Selection;setSel:(s:Selection)=>void;audio:AudioItem[];notify:(m:string)=>void;onError:(m:string)=>void;
 voiceSample:(v:NonNullable<VideoDoc['voice']>)=>Promise<{text:string;voice:string;audio:string}>}

export function Inspector(p:InspectorProps){
 const {sel,doc}=p;
 // 장면·자막이 바뀌면 패널 안의 입력 중 상태(차트 글, 단어 고치기)를 새로 시작한다.
 if(sel.kind==='scene'&&doc.scenes[sel.i])return <ScenePanel key={doc.scenes[sel.i].id} {...p} i={sel.i}/>;
 if(sel.kind==='caption'&&doc.scenes[sel.i]?.captions[sel.k])return <CaptionPanel key={doc.scenes[sel.i].id+':'+sel.k} {...p} i={sel.i} k={sel.k}/>;
 if(sel.kind==='music')return <MusicPanel {...p}/>;
 return <DocPanel {...p}/>;
}

function Head({title,sub,onBack}:{title:string;sub?:string;onBack?:()=>void}){
 return <header className={s.inspHead}>{onBack&&<button type="button" className={s.back} onClick={onBack} aria-label="영상 전체 설정으로">‹</button>}<div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div></header>;
}

function DocPanel({doc,setDoc,voiceSample,onError}:InspectorProps){
 const [sample,setSample]=useState<{text:string;voice:string;audio:string}|null>(null),[busy,setBusy]=useState(false);
 const set=(patch:Partial<VideoDoc>,note:string)=>setDoc({...doc,...patch},note);
 const opt=<K extends keyof VideoDoc>(k:K,v:VideoDoc[K]|undefined,note:string)=>{const next={...doc};if(v===undefined)delete next[k];else next[k]=v;setDoc(next,note);};
 const voice=doc.voice??{name:'alloy' as OpenAiVoice,speed:1};
 return <div className={s.insp}>
  <Head title="영상 설정" sub="장면이나 자막을 누르면 그것만 고칠 수 있어요."/>
  <section><h3>모양</h3>
   <Seg label="디자인" value={doc.look??'classic'} options={[['magazine','매거진'],['classic','기본']]} onChange={v=>opt('look',v==='magazine'?'magazine':undefined,'디자인')}/>
   <Seg label="글꼴" value={doc.font} options={FONTS} onChange={v=>setDoc(setTextStyle(doc,{font:v},{all:true}),'글꼴')}/>
   <F label="글자 색"><input type="color" value={doc.textColor??'#ffffff'} onChange={e=>setDoc(setTextStyle(doc,{color:e.target.value},{all:true}),'글자 색')}/></F>
   <F label="브랜드 색"><input type="color" value={doc.accent} onChange={e=>set({accent:e.target.value},'브랜드 색')}/></F>
  </section>
  <section><h3>자막</h3>
   <F label="자막 모양"><select value={doc.captionStyle} onChange={e=>set({captionStyle:e.target.value as VideoDoc['captionStyle']},'자막 모양')}>{PRESETS.map(([v,l])=><option key={v} value={v}>{l}</option>)}{doc.captionStyle==='custom'&&<option value="custom">직접 지정</option>}</select></F>
   <Seg label="나타나는 방식" value={doc.captionAnim??'none'} options={[['none','한 번에'],['typewriter','한 글자씩']]} onChange={v=>opt('captionAnim',v==='typewriter'?'typewriter':undefined,'자막 방식')}/>
   <label className={s.check}><input type="checkbox" checked={doc.burnCaptions!==false} onChange={e=>opt('burnCaptions',e.target.checked?undefined:false,'자막 입히기')}/>화면에 자막 입히기</label>
  </section>
  <section><h3>흐름</h3>
   <Seg label="장면 전환" value={doc.transition} options={[['fade','부드럽게'],['crossfade','겹쳐서'],['cut','바로']]} onChange={v=>set({transition:v},'장면 전환')}/>
   <label className={s.check}><input type="checkbox" checked={!!doc.progress} onChange={e=>opt('progress',e.target.checked||undefined,'진행 막대')}/>아래쪽 진행 막대</label>
  </section>
  <section><h3>낭독 목소리</h3>
   <F label="목소리"><select aria-label="낭독 목소리" value={voice.name} onChange={e=>{setSample(null);set({voice:{...voice,name:e.target.value as OpenAiVoice}},'목소리');}}>{OPENAI_VOICES.map(v=><option key={v} value={v}>{v}</option>)}</select></F>
   <F label={`말 빠르기 ${voice.speed.toFixed(2)}배`}><input type="range" aria-label="말 빠르기" min={.7} max={1.3} step={.05} value={voice.speed} onChange={e=>{setSample(null);set({voice:{...voice,speed:Number(e.target.value)}},'말 빠르기');}}/></F>
   <button type="button" className={s.btn} disabled={busy} onClick={async()=>{setBusy(true);try{setSample(await voiceSample(voice));}catch(e){onError((e as Error).message);}finally{setBusy(false);}}}>{busy?'만드는 중…':'미리 듣기'}</button>
   {sample&&<><audio controls autoPlay src={sample.audio} aria-label="목소리 미리 듣기"/><p className={s.note}>“{sample.text}”{sample.voice==='synthetic'?' · 개발용 무음 목소리':''}</p></>}
   <p className={s.note}>미리 듣기는 오늘 쓸 수 있는 음성 글자 수에서 빠집니다. 뷰어에서는 음성 대신 자막만 보여요.</p>
  </section>
 </div>;
}

function ScenePanel({doc,setDoc,i,setSel,audio,onError,notify}:InspectorProps&{i:number}){
 const sc=doc.scenes[i],[tab,setTab]=useState<'text'|'look'|'sound'>('text'),[upload,setUpload]=useState('');
 const [chart,setChart]=useState({text:chartToText(sc.chart),unit:sc.chart?.unit??''}),[chartError,setChartError]=useState('');
 const patch=(p:Partial<VideoScene>,note:string)=>setDoc({...doc,scenes:doc.scenes.map((x,k)=>k===i?{...x,...p}:x)},note);
 const replace=(next:VideoScene,note:string)=>setDoc({...doc,scenes:doc.scenes.map((x,k)=>k===i?next:x)},note);
 const without=(key:keyof VideoScene,note:string)=>{const next={...sc};delete next[key];replace(next,note);};
 const locked=timingLocked(sc);
 return <div className={s.insp}>
  <Head title={`장면 ${i+1}`} sub={`${sc.seconds}초${locked?' · 음성 길이로 맞춤':''}${i===0&&doc.look==='magazine'?' · 표지':''}`} onBack={()=>setSel({kind:'doc'})}/>
  <div className={s.tabs} role="tablist">{([['text','글자'],['look','화면'],['sound','소리']] as const).map(([v,l])=><button key={v} type="button" role="tab" aria-selected={tab===v} onClick={()=>setTab(v)}>{l}</button>)}</div>
  {tab==='text'&&<section>
   {doc.look==='magazine'&&i===0&&<F label="표지 작은 라벨"><input aria-label="표지 작은 라벨" maxLength={24} placeholder="예: STORY | 점심" value={sc.tag??''} onChange={e=>e.target.value?patch({tag:e.target.value},'표지 라벨'):without('tag','표지 라벨')}/></F>}
   <F label="화면 제목" hint={<Counter value={sc.headline} max={24}/>}><textarea rows={2} value={sc.headline} onChange={e=>patch({headline:e.target.value},'화면 제목')}/></F>
   <F label="화면 본문" hint={<Counter value={sc.body} max={60}/>}><textarea rows={3} value={sc.body} onChange={e=>patch({body:e.target.value},'화면 본문')}/></F>
   <F label="강조 단어 (쉼표로, 최대 5개)"><input value={(sc.keywords??[]).join(', ')} onChange={e=>{const k=e.target.value.split(',').map(x=>x.trim()).filter(Boolean).slice(0,5);if(k.length)patch({keywords:k},'강조 단어');else without('keywords','강조 단어');}}/></F>
   <F label="낭독 문장 (비우면 음성 없이 자막만)" hint={<Counter value={sc.narration} max={200}/>}><textarea rows={3} value={sc.narration} onChange={e=>patch({narration:e.target.value},'낭독 문장')}/></F>
   {locked?<p className={s.note}>낭독이 있는 장면은 MP4를 만들 때 음성 길이로 장면 길이와 자막 시간을 다시 정합니다.</p>
   :<F label="장면 길이 (초)"><input type="number" min={1} max={30} step={.1} value={sc.seconds} onChange={e=>{const v=Number(e.target.value);if(v>=1&&v<=30){const r=resizeScene(doc,i,v);setDoc(r.doc,'장면 길이');if(r.dropped)notify(`장면 밖으로 나간 자막 ${r.dropped}개를 뺐습니다.`);}}}/></F>}
   <button type="button" className={s.btn} onClick={()=>patch({captions:captionsFromText(sc.narration||sc.captions.map(c=>c.text).join(' ')||sc.body,sc.seconds)},'자막 다시 나누기')}>문장대로 자막 다시 나누기</button>
   <h3>이 장면만</h3>
   <Seg label="글꼴" value={sc.font??doc.font} options={FONTS} onChange={v=>setDoc(setTextStyle(doc,{font:v},{scene:i}),'장면 글꼴')}/>
   <F label="글자 색"><input type="color" value={sc.textColor??doc.textColor??'#ffffff'} onChange={e=>setDoc(setTextStyle(doc,{color:e.target.value},{scene:i}),'장면 글자 색')}/></F>
  </section>}
  {tab==='look'&&<section>
   <Seg label="움직임" value={sc.motion} options={MOTIONS} onChange={v=>patch({motion:v},'움직임')}/>
   {sc.video&&sc.motion!=='fade'&&sc.motion!=='none'&&<p className={s.note}>영상 장면은 &lsquo;서서히&rsquo;만 적용됩니다.</p>}
   <h3>사진</h3>
   <F label="사진 바꾸기"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{setDoc(swapPhoto(doc,i,await resizeImage(f)),'사진');}catch(x){onError((x as Error).message);}}}/></F>
   {sc.image?<button type="button" className={s.btn} disabled={!!sc.card} onClick={()=>{const next={...sc};delete next.image;next.background=next.background??doc.accent;replace(next,'사진 빼기');}}>사진 빼고 색 카드로</button>
   :<F label="카드 색"><input type="color" value={sc.background??doc.accent} onChange={e=>patch({background:e.target.value},'카드 색')}/></F>}
   <h3>영상</h3>
   {!sc.video?<F label="이 장면에 내 영상 넣기 (200MB 이하)" hint={upload&&<span role="status" className={s.note}>{upload}</span>}><input type="file" accept="video/mp4,video/quicktime,video/webm" disabled={!!upload||!!sc.card} onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{const v=await uploadVideo(f,n=>setUpload(`올리는 중 ${n}%`));patch({video:{source:v.id,start:0,end:Math.max(.5,Math.min(v.duration,60))}},'영상 넣기');}catch(x){onError((x as Error).message);}finally{setUpload('');}}}/></F>
   :<div className={s.grid2}>
    <F label="시작 (초)"><input type="number" min={0} step={.1} value={sc.video.start} onChange={e=>{const v=Number(e.target.value);if(v>=0&&v<sc.video!.end)patch({video:{...sc.video!,start:v}},'영상 구간');}}/></F>
    <F label="끝 (초)"><input type="number" min={0} step={.1} value={sc.video.end} onChange={e=>{const v=Number(e.target.value);if(v>sc.video!.start&&v-sc.video!.start<=60)patch({video:{...sc.video!,end:v}},'영상 구간');}}/></F>
    <SpeedSelect speed={sc.video.speed??1} onChange={v=>{const video={...sc.video!};if(v===1)delete video.speed;else video.speed=v;patch({video},'영상 속도');}}/>
    <button type="button" className={s.btn} onClick={()=>without('video','영상 빼기')}>영상 빼기</button>
   </div>}
   {(sc.image||sc.video)&&!sc.card&&<FrameAndColor compact scene={sc} onChange={v=>{const next={...sc};if(v.frame)next.frame=v.frame;else delete next.frame;if(v.color)next.color=v.color;else delete next.color;replace(next,'위치·색');}}
    onApplyAll={g=>{setDoc({...doc,scenes:doc.scenes.map(x=>{if(!x.image&&!x.video)return x;const n={...x};if(g)n.color=g;else delete n.color;return n;})},'색 보정 전체');notify('사진·영상이 있는 모든 장면에 같은 색 보정을 적용했습니다.');}}/>}
   {!sc.card&&<details className={s.fold} open={!!sc.chart}><summary>막대 차트 {sc.chart?`(${sc.chart.items.length}개)`:''}</summary>
    {(()=>{const apply=(n:{text:string;unit:string})=>{setChart(n);try{const c=chartFromText(n.text,n.unit);if(c&&(c.items.length<2||c.items.length>6))throw new Error('차트는 막대 2~6개입니다.');const next={...sc};if(c)next.chart=c;else delete next.chart;replace(next,'차트');setChartError('');}catch(e){setChartError((e as Error).message);}};
     return <><textarea aria-label="차트 항목" rows={4} placeholder={'라떼: 1200\n아메리카노: 860'} value={chart.text} onChange={e=>apply({text:e.target.value,unit:chart.unit})}/>
      <F label="단위"><input aria-label="차트 단위" maxLength={6} value={chart.unit} placeholder="잔, 원, %" onChange={e=>apply({text:chart.text,unit:e.target.value})}/></F>
      <p className={s.note}>한 줄에 &quot;이름: 숫자&quot;로 2~6줄. 비우면 차트를 뺍니다.</p>{chartError&&<p role="alert" className={s.err}>{chartError}</p>}</>;})()}
   </details>}
  </section>}
  {tab==='sound'&&<section><SfxControl scene={sc} audio={audio} onChange={sfx=>{const next={...sc};if(sfx)next.sfx=sfx;else delete next.sfx;replace(next,'효과음');}}/>
   <p className={s.note}>효과음은 MP4에서 들립니다. 뷰어에서는 아직 재생하지 않아요.</p></section>}
 </div>;
}

function CaptionPanel({doc,setDoc,i,k,setSel,notify}:InspectorProps&{i:number;k:number}){
 const sc=doc.scenes[i],c=sc.captions[k],[from,setFrom]=useState(''),[to,setTo]=useState(''),locked=timingLocked(sc);
 const setText=(text:string)=>setDoc({...doc,scenes:doc.scenes.map((x,j)=>j===i?{...x,captions:x.captions.map((y,m)=>m===k?{...y,text}:y)}:x)},'자막 글');
 return <div className={s.insp}>
  <Head title={`자막 · 장면 ${i+1}`} sub={`${c.start}초 ~ ${c.end}초`} onBack={()=>setSel({kind:'scene',i})}/>
  {locked?<section>
   <p className={s.quote}>{c.text}</p>
   <p className={s.note}>이 장면은 낭독이 있어서, MP4를 만들 때 낭독 문장으로 자막 글과 시간을 다시 만듭니다. 자막을 바꾸려면 장면의 낭독 문장을 고쳐 주세요.</p>
   <button type="button" className={s.btn} onClick={()=>setSel({kind:'scene',i})}>낭독 문장 고치기</button>
  </section>:<section>
   <F label="문장" hint={<Counter value={c.text} max={40}/>}><textarea rows={3} value={c.text} onChange={e=>setText(e.target.value)}/></F>
   <div className={s.grid2}>
    <F label="시작 (초)"><input type="number" step={.1} min={0} value={c.start} onChange={e=>setDoc(resizeCaption(doc,i,k,'start',Number(e.target.value)),'자막 시간')}/></F>
    <F label="끝 (초)"><input type="number" step={.1} min={0} value={c.end} onChange={e=>setDoc(resizeCaption(doc,i,k,'end',Number(e.target.value)),'자막 시간')}/></F>
   </div>
   <p className={s.note}>타임라인에서 자막 블록을 끌거나 양끝을 당겨도 됩니다.</p>
   <button type="button" className={`${s.btn} ${s.danger}`} onClick={()=>{setDoc(removeCaption(doc,i,k),'자막 빼기');setSel({kind:'scene',i});}}>이 자막 빼기</button>
  </section>}
  <section><h3>단어 고치기</h3>
   <div className={s.grid2}><F label="틀린 단어"><input value={from} onChange={e=>setFrom(e.target.value)}/></F><F label="바른 단어"><input value={to} onChange={e=>setTo(e.target.value)}/></F></div>
   <div className={s.row}>
    <button type="button" className={s.btn} disabled={!from||!c.text.includes(from)} onClick={()=>{setDoc(replaceWord(doc,from,to,{scene:i,caption:k}),'단어 고치기');notify('이 자막을 고쳤습니다.');}}>이 자막만</button>
    <button type="button" className={s.btn} disabled={!from||!countWord(doc,from)} onClick={()=>{const n=countWord(doc,from);setDoc(replaceWord(doc,from,to,{all:true}),'단어 모두 고치기');notify(`같은 단어 ${n}곳을 모두 고쳤습니다. 낭독 문장도 같이 바뀌었습니다.`);}}>모두 바꾸기 ({from?countWord(doc,from):0})</button>
   </div>
  </section>
 </div>;
}

function MusicPanel({doc,setDoc,audio,setSel}:InspectorProps){
 const b=doc.bgm,set=(p:Partial<NonNullable<VideoDoc['bgm']>>)=>setDoc({...doc,bgm:{...b!,...p}},'배경음악');
 return <div className={s.insp}>
  <Head title="배경음악" onBack={()=>setSel({kind:'doc'})}/>
  <section>
   <F label="음원"><select value={b?.file??''} onChange={e=>{const a=audio.find(x=>`${x.id}.${x.ext}`===e.target.value);if(!a){const next={...doc};delete next.bgm;setDoc(next,'배경음악 빼기');return;}
    setDoc({...doc,bgm:{file:`${a.id}.${a.ext}`,title:a.name,author:'',source:a.source||'직접 올림',license:a.license,start:b?.start??0,volume:b?.volume??.25,fadeIn:b?.fadeIn??0,fadeOut:b?.fadeOut??2,duck:b?.duck??true}},'배경음악');}}>
    <option value="">없음</option>{audio.map(a=><option key={a.id} value={`${a.id}.${a.ext}`}>{a.name} ({a.duration}초)</option>)}</select></F>
   {!audio.length&&<p className={s.note}>올린 음악이 없습니다. 이용 조건을 확인한 음악을 먼저 올려 주세요.</p>}
   {b&&<>
    <F label={`볼륨 ${Math.round(b.volume*100)}%`}><input type="range" min={0} max={1} step={.05} value={b.volume} onChange={e=>set({volume:Number(e.target.value)})}/></F>
    <div className={s.grid2}>
     <F label="시작 구간 (초)"><input type="number" min={0} step={.5} value={b.start} onChange={e=>set({start:Math.max(0,Number(e.target.value))})}/></F>
     <F label="페이드 인 (초)"><input type="number" min={0} max={10} step={.5} value={b.fadeIn} onChange={e=>set({fadeIn:Math.min(10,Math.max(0,Number(e.target.value)))})}/></F>
     <F label="페이드 아웃 (초)"><input type="number" min={0} max={10} step={.5} value={b.fadeOut} onChange={e=>set({fadeOut:Math.min(10,Math.max(0,Number(e.target.value)))})}/></F>
    </div>
    <label className={s.check}><input type="checkbox" checked={b.duck} onChange={e=>set({duck:e.target.checked})}/>말할 때 음악 낮추기 (MP4에서)</label>
    <p className={s.note}>음원: {b.title} · 출처 {b.source} · 이용 조건 {b.license}</p>
   </>}
  </section>
 </div>;
}
