// 장면 편집 화면(글·자막·스타일·음악·버전).
'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import s from './editor.module.css';
import type {VideoDoc,VideoScene} from '@/features/video/utils/scene-doc';
import {captionsFromText} from '@/features/video/utils/scene-doc';
import {countWord,replaceWord,swapPhoto,usedPhotos,setTextStyle,chartToText,chartFromText,splitScene,emptyHistory,recordEdit,undoEdit,redoEdit} from '@/features/video/utils/editing';
import {SplitControl,SpeedSelect,FrameAndColor,SfxControl,ExportControl} from './pro-controls';
import {DEFAULT_EXPORT,type ExportSettings} from '@/features/video/utils/export-settings';
import type {FontId} from '@/features/video/render/text-outline';
import {Counter} from './template-picker';
import {resizeImage,uploadVideo} from '@/features/video/utils/upload';
import {api} from './app';
import {OPENAI_VOICES,type OpenAiVoice} from '@/features/video/utils/voices';

export type AudioItem={id:string;name:string;ext:string;license:string;source:string;duration:number};
type Render={id:string;version:number;kind:'preview'|'final';seconds:number;bytes:number;createdAt:string;stale:boolean;export?:ExportSettings};
export type OpenDoc={meta:{id:string;title:string;templateId:string;version:number;updatedAt:string;handoff?:{requestId:string;index:number;count:number}};doc:VideoDoc;versions:{version:number;note:string;createdAt:string}[];renders:Render[]};
type Finding={scene:number;where:string;value:string;expected?:string;message:string};
const MOTIONS:[VideoScene['motion'],string][]=[['none','움직임 없음'],['fade','서서히 나타남'],['slide','옆에서 밀려옴'],['zoom','천천히 다가감']];
const PRESETS:[VideoDoc['captionStyle'],string][]=[['basic','기본 흰 글자 + 검은 상자'],['yellow','노란 강조'],['brand-box','브랜드색 상자'],['top-small','상단 작은 자막']];
const FONTS:[FontId,string][]=[['pretendard','프리텐다드'],['noto-sans-kr','Noto Sans KR']];
const changes=(a:VideoDoc,b:VideoDoc)=>{let n=0;if(JSON.stringify({...a,scenes:[]})!==JSON.stringify({...b,scenes:[]}))n++;const len=Math.max(a.scenes.length,b.scenes.length);for(let i=0;i<len;i++)if(JSON.stringify(a.scenes[i])!==JSON.stringify(b.scenes[i]))n++;return n;};
const total=(d:VideoDoc)=>Math.round(d.scenes.reduce((n,x)=>n+x.seconds,0)*10)/10;
const newId=()=>'scene-'+Math.random().toString(36).slice(2,8);

/** D63: 글쓰기가 먼저(장면 글, 자막)이고 스타일·음악·버전은 아래에 둔다. */
export function SceneEditor({open,audio,onChanged,onError}:{open:OpenDoc;audio:AudioItem[];onChanged:()=>Promise<void>|void;onError:(m:string)=>void}){
 const [doc,setDocRaw]=useState<VideoDoc>(open.doc),[sel,setSel]=useState(0),[busy,setBusy]=useState(''),[notice,setNotice]=useState('');
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[capSel,setCapSel]=useState(0),[scope,setScope]=useState<'one'|'all'>('all');
 const [chartDraft,setChartDraft]=useState<{scene:string;text:string;unit:string}|null>(null),[chartError,setChartError]=useState('');
 const [upload,setUpload]=useState(''),[sample,setSample]=useState<{text:string;voice:string;audio:string}|null>(null);
 const [material,setMaterial]=useState(''),[findings,setFindings]=useState<Finding[]|null>(null),[photos,setPhotos]=useState<string[]>([]),[title,setTitle]=useState(open.meta.title);
 // 실행 취소·다시 실행: 한 칸에서 0.8초 안에 입력한 것은 한 단계다. 저장할 때마다 기록을 새로 시작한다.
 const [history,setHistory]=useState(emptyHistory),lastEdit=useRef(0),[exp,setExp]=useState<ExportSettings>(DEFAULT_EXPORT);
 const setDoc=(next:VideoDoc)=>{const now=Date.now();if(now-lastEdit.current>800)setHistory(h=>recordEdit(h,doc));lastEdit.current=now;setDocRaw(next);};
 const undo=()=>{const r=undoEdit(history,doc);if(!r)return;setHistory(r.history);setDocRaw(r.doc);lastEdit.current=0;setSel(i=>Math.min(i,r.doc.scenes.length-1));};
 const redo=()=>{const r=redoEdit(history,doc);if(!r)return;setHistory(r.history);setDocRaw(r.doc);lastEdit.current=0;setSel(i=>Math.min(i,r.doc.scenes.length-1));};
 const keys=useRef({undo,redo});keys.current={undo,redo};
 useEffect(()=>{const on=(e:KeyboardEvent)=>{const t=e.target as HTMLElement|null;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable))return;
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)keys.current.redo();else keys.current.undo();}
  else if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='y'){e.preventDefault();keys.current.redo();}};
  window.addEventListener('keydown',on);return()=>window.removeEventListener('keydown',on);},[]);
 const dirty=changes(open.doc,doc),scene=doc.scenes[sel]??doc.scenes[0],used=useMemo(()=>usedPhotos(doc),[doc]);
 const latest=open.renders[0];
 const patch=(p:Partial<VideoScene>)=>setDoc({...doc,scenes:doc.scenes.map((x,i)=>i===sel?{...x,...p}:x)});
 async function act(label:string,f:()=>Promise<void>){setBusy(label);setNotice('');onError('');try{await f();}catch(e){onError((e as Error).message);}finally{setBusy('');}}
 const post=(data:Record<string,unknown>)=>api<Record<string,unknown>>('/api/cora/video-editor',{id:open.meta.id,...data});
 const moveScene=(d:number)=>{const j=sel+d;if(j<0||j>=doc.scenes.length)return;const scenes=[...doc.scenes];[scenes[sel],scenes[j]]=[scenes[j],scenes[sel]];setDoc({...doc,scenes});setSel(j);};
 const renderReason=dirty?`저장하지 않은 변경 ${dirty}곳이 있습니다. 저장한 뒤 렌더할 수 있어요.`:busy?'다른 작업이 끝나기를 기다리는 중입니다.':'';
 const file=(r:Render,kind:'mp4'|'srt'|'manifest'|'gif',inline=false)=>`/api/cora/video-editor?id=${encodeURIComponent(open.meta.id)}&render=${r.id}&file=${kind}${inline?'&inline=1':''}`;

 return <>
  <section className={s.panel}>
   <div className={s.row} style={{justifyContent:'space-between'}}>
    <label className={s.field} style={{flex:'1 1 260px'}}>영상 제목<input value={title} maxLength={80} onChange={e=>setTitle(e.target.value)} onBlur={()=>title.trim()&&title!==open.meta.title&&act('rename',async()=>{await post({action:'rename',title});await onChanged();})}/></label>
    <div className={s.row}>
     <span className={dirty?`${s.badge} ${s.warnBadge}`:s.badge} role="status">{dirty?`저장 안 됨 (변경 ${dirty}곳)`:`저장됨 ${new Date(open.meta.updatedAt).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})} · v${open.meta.version}`}</span>
     <button className={s.btn} aria-label="실행 취소" title="실행 취소 (Ctrl/⌘+Z)" disabled={!history.past.length} onClick={undo}>↶ 실행 취소</button><button className={s.btn} aria-label="다시 실행" title="다시 실행 (Ctrl/⌘+Shift+Z)" disabled={!history.future.length} onClick={redo}>↷ 다시 실행</button>
     <button className={`${s.btn} ${s.primary}`} disabled={!dirty||!!busy} onClick={()=>act('save',async()=>{await post({action:'save',expectedVersion:open.meta.version,doc,note:'편집'});await onChanged();})}>{busy==='save'?'저장 중…':'저장'}</button>
    </div>
   </div>
   <div className={s.row}>
    <button className={s.btn} disabled={!!renderReason} onClick={()=>act('preview',async()=>{await post({action:'render',version:open.meta.version,kind:'preview',confirm:true});await onChanged();})}>{busy==='preview'?'미리 렌더 중…':'미리 보기 렌더(540px)'}</button>
    <button className={`${s.btn} ${s.primary}`} disabled={!!renderReason} onClick={()=>act('final',async()=>{await post({action:'render',version:open.meta.version,kind:'final',confirm:true,export:exp});await onChanged();})}>{busy==='final'?'MP4 만드는 중…':'MP4 만들기'}</button><span className={s.muted}>저장본 v{open.meta.version} 기준 · 약 {total(doc)}초</span>
    {renderReason&&<span className={s.reason}>{renderReason}</span>}
   </div>
   <ExportControl value={exp} seconds={total(doc)} onChange={setExp}/>
   {notice&&<p className={s.notice} role="status">{notice}</p>}
  </section>

  <div className={s.editor}>
   <section className={s.panel} aria-label="미리 보기와 내보낸 파일">
    <h2>미리 보기</h2>
    {latest?<><video className={s.video} controls src={file(latest,'mp4',true)} key={latest.id}/>
     <p className={s.muted}>{latest.kind==='final'?'MP4':'미리 보기'} · 저장본 v{latest.version} · {latest.seconds}초{latest.stale?` · 지금 저장본은 v${open.meta.version}입니다. 다시 렌더해 주세요.`:''}</p></>:<p className={s.muted}>아직 렌더한 영상이 없습니다. 저장한 뒤 미리 보기 렌더를 눌러 주세요.</p>}
    <h3>내보낸 파일</h3>
    {!open.renders.length?<p className={s.muted}>없음</p>:<div className={s.tableWrap}><table className={s.list}><thead><tr><th>종류</th><th>저장본</th><th>길이</th><th>만든 시각</th><th>받기</th></tr></thead><tbody>
     {open.renders.map(r=><tr key={r.id}><td>{r.kind==='final'?`MP4${r.export&&(r.export.scale!==1||r.export.fps!==30||r.export.quality!=='standard')?` · ${Math.round(r.export.scale*100)}% · ${r.export.fps}fps · ${({high:'높음',standard:'보통',small:'작게'})[r.export.quality]}`:''}`:'미리 보기'}</td><td>v{r.version}{r.stale&&<> <span className={`${s.badge} ${s.warnBadge}`}>파일은 v{r.version}</span></>}</td><td>{r.seconds}초</td><td>{new Date(r.createdAt).toLocaleString('ko-KR')}</td>
      <td className={s.row}><a className={s.btn} href={file(r,'mp4')}>MP4</a><a className={s.btn} href={file(r,'srt')}>자막</a><a className={s.btn} href={file(r,'manifest')}>기록</a>{r.export?.format==='gif'&&<a className={s.btn} href={file(r,'gif')}>GIF</a>}</td></tr>)}
    </tbody></table></div>}
   </section>

   <section className={s.panel} aria-label="장면 편집">
    <h2>장면 ({doc.scenes.length}개 · 약 {total(doc)}초)</h2>
    <div className={s.strip} role="list">{doc.scenes.map((x,i)=><button key={x.id} role="listitem" className={s.scene} aria-pressed={i===sel} onClick={()=>{setSel(i);setCapSel(0);}}>
     <span className={s.swatch} style={x.image?{backgroundImage:`url(${x.image})`}:{background:x.background??doc.accent}}/><b>#{i+1}{x.video?' · 영상':''}</b><span>{x.seconds}초</span></button>)}</div>
    <div className={s.row}>
     <button className={s.btn} disabled={sel===0} onClick={()=>moveScene(-1)}>앞으로</button><button className={s.btn} disabled={sel===doc.scenes.length-1} onClick={()=>moveScene(1)}>뒤로</button>
     <button className={s.btn} disabled={doc.scenes.length>=20} onClick={()=>{const copy={...structuredClone(scene),id:newId()};const scenes=[...doc.scenes];scenes.splice(sel+1,0,copy);setDoc({...doc,scenes});setSel(sel+1);}}>장면 복제</button>
     <button className={`${s.btn} ${s.danger}`} disabled={doc.scenes.length<=2} onClick={()=>{setDoc({...doc,scenes:doc.scenes.filter((_,i)=>i!==sel)});setSel(Math.max(0,sel-1));}}>장면 삭제</button>
    </div>
    <SplitControl key={scene.id+':'+scene.seconds} scene={scene} disabled={doc.scenes.length>=20} onSplit={at=>{try{setDoc(splitScene(doc,sel,at,newId()));setNotice(`${sel+1}번 장면을 ${at}초에서 둘로 나눴습니다.`);}catch(e){onError((e as Error).message);}}}/>

    {doc.look==='magazine'&&sel===0&&<label className={s.field}>표지 작은 라벨(예: STORY | 점심, 비우면 안 보임)<input aria-label="표지 작은 라벨" maxLength={24} value={scene.tag??''} onChange={e=>{const next={...scene};if(e.target.value)next.tag=e.target.value;else delete next.tag;setDoc({...doc,scenes:doc.scenes.map((x,i)=>i===sel?next:x)});}}/></label>}
    <label className={s.field}>화면 제목<input value={scene.headline} onChange={e=>patch({headline:e.target.value})}/><Counter value={scene.headline} max={24}/></label>
    <label className={s.field}>화면 본문<textarea value={scene.body} onChange={e=>patch({body:e.target.value})}/><Counter value={scene.body} max={60}/></label>
    <label className={s.field}>낭독 문장(비우면 음성 없이 자막만)<textarea value={scene.narration} onChange={e=>patch({narration:e.target.value})}/><Counter value={scene.narration} max={200}/></label>
    {!scene.narration.trim()&&<label className={s.field}>장면 길이(초)<input type="number" min={1} max={30} step={.5} value={scene.seconds} onChange={e=>{const v=Number(e.target.value);if(v>=1&&v<=30)patch({seconds:v,captions:scene.captions.filter(c=>c.end<=v)});}}/></label>}
    {scene.narration.trim()&&<p className={s.muted}>낭독이 있는 장면은 렌더할 때 음성 길이로 장면 길이와 자막 시간을 다시 정합니다.</p>}
    <label className={s.field}>강조 단어(쉼표로 구분, 최대 5개)<input value={(scene.keywords??[]).join(', ')} onChange={e=>{const k=e.target.value.split(',').map(x=>x.trim()).filter(Boolean).slice(0,5);patch(k.length?{keywords:k}:{keywords:undefined});}}/></label>

    <h3>자막 (문장 단위)</h3>
    <div className={s.captions}>{scene.captions.map((c,k)=><div key={k} className={s.caption}>
     <label className={s.field}>시작<input type="number" step={.1} min={0} value={c.start} onChange={e=>patch({captions:scene.captions.map((x,j)=>j===k?{...x,start:Number(e.target.value)}:x)})}/></label>
     <label className={s.field}>끝<input type="number" step={.1} min={0} value={c.end} onChange={e=>patch({captions:scene.captions.map((x,j)=>j===k?{...x,end:Number(e.target.value)}:x)})}/></label>
     <label className={s.field}>문장 <input value={c.text} onFocus={()=>setCapSel(k)} onChange={e=>patch({captions:scene.captions.map((x,j)=>j===k?{...x,text:e.target.value}:x)})}/><Counter value={c.text} max={40}/></label>
     <button className={`${s.btn} ${s.danger}`} onClick={()=>patch({captions:scene.captions.filter((_,j)=>j!==k)})}>빼기</button></div>)}</div>
    <div className={s.row}><button className={s.btn} onClick={()=>patch({captions:captionsFromText(scene.narration||scene.captions.map(c=>c.text).join(' ')||scene.body,scene.seconds)})}>문장대로 자막 다시 나누기</button></div>
    <div className={s.panel}><h3>자막 단어 고치기</h3>
     <div className={s.row}><label className={s.field}>틀린 단어<input value={from} onChange={e=>setFrom(e.target.value)}/></label><label className={s.field}>바른 단어<input value={to} onChange={e=>setTo(e.target.value)}/></label></div>
     <div className={s.row}>
      <button className={s.btn} disabled={!from||!scene.captions[capSel]?.text.includes(from)} onClick={()=>{setDoc(replaceWord(doc,from,to,{scene:sel,caption:capSel}));setNotice(`${sel+1}번 장면 자막 하나를 고쳤습니다.`);}}>선택한 자막만 고치기</button>
      <button className={s.btn} disabled={!from||!countWord(doc,from)} onClick={()=>{const n=countWord(doc,from);setDoc(replaceWord(doc,from,to,{all:true}));setNotice(`같은 단어 ${n}곳을 모두 고쳤습니다. 낭독 문장도 같이 바뀌었습니다.`);}}>같은 단어 모두 바꾸기 ({from?countWord(doc,from):0})</button>
     </div></div>

    <h3>사진과 배경</h3>
    <div className={s.row}>
     <label className={s.field}>이 장면 사진 바꾸기<input type="file" accept="image/png,image/jpeg,image/webp" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{const url=await resizeImage(f);setPhotos(p=>p.includes(url)?p:[url,...p].slice(0,12));setDoc(swapPhoto(doc,sel,url));}catch(x){onError((x as Error).message);}}}/></label>
     {scene.image&&<button className={s.btn} onClick={()=>{const next={...scene};delete next.image;next.background=next.background??doc.accent;setDoc({...doc,scenes:doc.scenes.map((x,i)=>i===sel?next:x)});}}>사진 빼고 색 카드로</button>}
     {!scene.image&&<label className={s.field}>카드 색<input type="color" value={scene.background??doc.accent} onChange={e=>patch({background:e.target.value})}/></label>}
    </div>
    <div className={s.row}>
     <label className={s.field}>이 장면에 내 영상 넣기(200MB 이하)<input type="file" accept="video/mp4,video/quicktime,video/webm" disabled={!!upload} onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{const v=await uploadVideo(f,p=>setUpload(`올리는 중 ${p}%`));patch({video:{source:v.id,start:0,end:Math.max(.5,Math.min(v.duration,60))}});setNotice('영상을 넣었습니다. 쓸 구간을 고르고 저장해 주세요.');}catch(x){onError((x as Error).message);}finally{setUpload('');}}}/></label>
     {upload&&<span role="status" className={s.muted}>{upload}</span>}
    </div>
    {scene.video&&<div className={s.row}><span className={s.badge}>영상 사용 중</span>
     <label className={s.field}>시작(초)<input type="number" min={0} step={.1} value={scene.video.start} onChange={e=>{const v=Number(e.target.value);if(v>=0&&v<scene.video!.end)patch({video:{...scene.video!,start:v}});}}/></label>
     <label className={s.field}>끝(초)<input type="number" min={0} step={.1} value={scene.video.end} onChange={e=>{const v=Number(e.target.value);if(v>scene.video!.start&&v-scene.video!.start<=60)patch({video:{...scene.video!,end:v}});}}/></label>
     <SpeedSelect speed={scene.video.speed??1} onChange={v=>{const video={...scene.video!};if(v===1)delete video.speed;else video.speed=v;patch({video});}}/>
     <button className={s.btn} onClick={()=>{const next={...scene};delete next.video;setDoc({...doc,scenes:doc.scenes.map((x,i)=>i===sel?next:x)});}}>영상 빼기</button>
     <span className={s.muted}>영상이 장면보다 짧으면 마지막 화면이 멈춰 이어집니다. 영상 장면은 움직임 효과 중 '서서히 나타남'만 적용됩니다.</span></div>}
    {photos.length>0&&<div className={s.strip}>{photos.map(p=><button key={p.slice(-24)} className={s.scene} onClick={()=>setDoc(swapPhoto(doc,sel,p))} aria-label="이 사진을 선택한 장면에 넣기"><span className={s.swatch} style={{backgroundImage:`url(${p})`}}/>{used.has(p)&&<span className={s.badge}>사용중</span>}</button>)}</div>}
    {(scene.image||scene.video)&&<FrameAndColor scene={scene} videoThumb={!scene.image} onChange={p=>{const next={...scene};if(p.frame)next.frame=p.frame;else delete next.frame;if(p.color)next.color=p.color;else delete next.color;setDoc({...doc,scenes:doc.scenes.map((x,i)=>i===sel?next:x)});}}
     onApplyAll={g=>{setDoc({...doc,scenes:doc.scenes.map(x=>{if(!x.image&&!x.video)return x;const n={...x};if(g)n.color=g;else delete n.color;return n;})});setNotice('사진·영상이 있는 모든 장면에 같은 색 보정을 적용했습니다.');}}/>}
    <SfxControl scene={scene} audio={audio} onChange={sfx=>{const next={...scene};if(sfx)next.sfx=sfx;else delete next.sfx;setDoc({...doc,scenes:doc.scenes.map((x,i)=>i===sel?next:x)});}}/>
    <label className={s.field}>움직임<select value={scene.motion} onChange={e=>patch({motion:e.target.value as VideoScene['motion']})}>{MOTIONS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
    <details className={s.field} open={!!scene.chart}><summary>막대 차트 {scene.chart?`(${scene.chart.items.length}개)`:'(없음)'}</summary>
     {(()=>{const d=chartDraft?.scene===scene.id?chartDraft:{scene:scene.id,text:chartToText(scene.chart),unit:scene.chart?.unit??''};
      const apply=(n:{text:string;unit:string})=>{setChartDraft({scene:scene.id,...n});try{const c=chartFromText(n.text,n.unit);if(c&&(c.items.length<2||c.items.length>6))throw new Error('차트는 막대 2~6개입니다.');const next={...scene};if(c)next.chart=c;else delete next.chart;setDoc({...doc,scenes:doc.scenes.map((x,k)=>k===sel?next:x)});setChartError('');}catch(e){setChartError((e as Error).message);}};
      return <><textarea aria-label="차트 항목" rows={4} placeholder={'라떼: 1200\n아메리카노: 860'} value={d.text} onChange={e=>apply({text:e.target.value,unit:d.unit})}/>
       <label>단위<input aria-label="차트 단위" maxLength={6} value={d.unit} placeholder="잔, 원, %" onChange={e=>apply({text:d.text,unit:e.target.value})}/></label>
       <span className={s.muted}>한 줄에 &quot;이름: 숫자&quot;로 2~6줄. 비우면 차트를 뺍니다.</span>{chartError&&<span role="alert" className={s.error}>{chartError}</span>}</>;})()}
    </details>
   </section>
  </div>

  <section className={s.panel} aria-label="글꼴과 색"><h2>글꼴과 글자 색</h2>
   <div className={s.row}>{(['one','all'] as const).map(v=><label key={v} className={s.row}><input type="radio" name="scope" checked={scope===v} onChange={()=>setScope(v)}/>{v==='one'?`이 장면만 (#${sel+1})`:'전체 글'}</label>)}</div>
   <div className={s.grid}>{FONTS.map(([id,label])=><button key={id} className={s.cardBtn} aria-pressed={(scope==='one'?scene.font??doc.font:doc.font)===id} onClick={()=>setDoc(setTextStyle(doc,{font:id},scope==='one'?{scene:sel}:{all:true}))}>
    <b>{label}</b>{/* eslint-disable-next-line @next/next/no-img-element */}<img alt={`${label}로 그린 예문`} src={`/api/cora/video-editor?fontSample=${id}`} style={{height:28,width:"auto",maxWidth:"100%"}}/></button>)}</div>
   <label className={s.field}>글자 색<input type="color" value={(scope==='one'?scene.textColor:undefined)??doc.textColor??'#ffffff'} onChange={e=>setDoc(setTextStyle(doc,{color:e.target.value},scope==='one'?{scene:sel}:{all:true}))}/></label>
  </section>

  <section className={s.panel} aria-label="낭독 목소리"><h2>낭독 목소리</h2>
   <p className={s.muted}>낭독이 있는 장면을 이 목소리로 읽습니다. 미리 듣기는 첫 낭독 문장(최대 60자)을 읽고, 오늘 쓸 수 있는 음성 글자 수에서 빠집니다.</p>
   <div className={s.grid}>
    <label className={s.field}>목소리<select aria-label="낭독 목소리" value={doc.voice?.name??'alloy'} onChange={e=>{setSample(null);setDoc({...doc,voice:{name:e.target.value as OpenAiVoice,speed:doc.voice?.speed??1}});}}>{OPENAI_VOICES.map(v=><option key={v} value={v}>{v}</option>)}</select></label>
    <label className={s.field}>말 빠르기 {(doc.voice?.speed??1).toFixed(2)}배<input type="range" aria-label="말 빠르기" min={.7} max={1.3} step={.05} value={doc.voice?.speed??1} onChange={e=>{setSample(null);setDoc({...doc,voice:{name:doc.voice?.name??'alloy',speed:Number(e.target.value)}});}}/></label>
   </div>
   <div className={s.row}><button className={s.btn} disabled={!!busy} onClick={()=>act('voice',async()=>{const v=await post({action:'voice-sample',voice:doc.voice??{name:'alloy',speed:1}});setSample(v.sample as {text:string;voice:string;audio:string});})}>{busy==='voice'?'만드는 중…':'미리 듣기'}</button>
    {sample&&<><audio controls autoPlay src={sample.audio} aria-label="목소리 미리 듣기"/><span className={s.muted}>“{sample.text}”{sample.voice==='synthetic'?' · 개발용 무음 목소리(서버에 OpenAI 음성이 켜지면 실제 목소리)':''}</span></>}</div>
  </section>

  <section className={s.panel} aria-label="영상 설정"><h2>자막 모양, 전환, 배경음악</h2>
   <div className={s.grid}>
    <label className={s.field}>디자인<select aria-label="디자인" value={doc.look??'classic'} onChange={e=>{const next={...doc};if(e.target.value==='magazine')next.look='magazine';else delete next.look;setDoc(next);}}><option value="magazine">매거진(표지·본문 레이아웃)</option><option value="classic">기본</option></select></label>
    <label className={s.field}>자막 모양<select value={doc.captionStyle} onChange={e=>setDoc({...doc,captionStyle:e.target.value as VideoDoc['captionStyle']})}>{PRESETS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
    <label className={s.field}>자막 나타나는 방식<select aria-label="자막 나타나는 방식" value={doc.captionAnim??'none'} onChange={e=>{const next={...doc};if(e.target.value==='typewriter')next.captionAnim='typewriter';else delete next.captionAnim;setDoc(next);}}><option value="none">한 번에</option><option value="typewriter">한 글자씩 (타자 치듯)</option></select></label>
    <label className={s.field}>장면 전환<select value={doc.transition} onChange={e=>setDoc({...doc,transition:e.target.value as VideoDoc['transition']})}><option value="fade">부드럽게</option><option value="crossfade">겹쳐서 바뀜</option><option value="cut">바로 넘김</option></select></label>
    <label className={s.row}><input type="checkbox" checked={!!doc.progress} onChange={e=>{const next={...doc};if(e.target.checked)next.progress=true;else delete next.progress;setDoc(next);}}/>아래쪽 진행 막대 (글자 색)</label>
    <label className={s.field}>배경음악<select value={doc.bgm?.file??''} onChange={e=>{const a=audio.find(x=>`${x.id}.${x.ext}`===e.target.value);if(!a){const next={...doc};delete next.bgm;setDoc(next);return;}
     setDoc({...doc,bgm:{file:`${a.id}.${a.ext}`,title:a.name,author:'',source:a.source||'직접 올림',license:a.license,start:doc.bgm?.start??0,volume:doc.bgm?.volume??.25,fadeIn:doc.bgm?.fadeIn??0,fadeOut:doc.bgm?.fadeOut??2,duck:doc.bgm?.duck??true}});}}>
     <option value="">없음</option>{audio.map(a=><option key={a.id} value={`${a.id}.${a.ext}`}>{a.name} ({a.duration}초)</option>)}</select></label>
   </div>
   {!audio.length&&<p className={s.muted}>올린 음악이 없습니다. 이용 조건을 확인한 음악을 먼저 올려 주세요.</p>}
   {doc.bgm&&<div className={s.grid}>
    <label className={s.field}>시작 구간(초)<input type="number" min={0} step={.5} value={doc.bgm.start} onChange={e=>setDoc({...doc,bgm:{...doc.bgm!,start:Math.max(0,Number(e.target.value))}})}/></label>
    <label className={s.field}>볼륨 {Math.round(doc.bgm.volume*100)}%<input type="range" min={0} max={1} step={.05} value={doc.bgm.volume} onChange={e=>setDoc({...doc,bgm:{...doc.bgm!,volume:Number(e.target.value)}})}/></label>
    <label className={s.field}>페이드 인(초)<input type="number" min={0} max={10} step={.5} value={doc.bgm.fadeIn} onChange={e=>setDoc({...doc,bgm:{...doc.bgm!,fadeIn:Number(e.target.value)}})}/></label>
    <label className={s.field}>페이드 아웃(초)<input type="number" min={0} max={10} step={.5} value={doc.bgm.fadeOut} onChange={e=>setDoc({...doc,bgm:{...doc.bgm!,fadeOut:Number(e.target.value)}})}/></label>
    <label className={s.row}><input type="checkbox" checked={doc.bgm.duck} onChange={e=>setDoc({...doc,bgm:{...doc.bgm!,duck:e.target.checked}})}/>말할 때 음악 낮추기</label>
    <p className={s.muted}>음원: {doc.bgm.title} · 출처 {doc.bgm.source} · 이용 조건 {doc.bgm.license}</p>
   </div>}
  </section>

  {open.meta.handoff&&<section className={s.panel} aria-label="제작 요청 결과 제출"><h2>제작 요청에 결과 제출</h2>
   <p className={s.muted}>이 영상은 제작 인계함 요청의 {open.meta.handoff.index+1}/{open.meta.handoff.count}번째 영상입니다. 제출하면 저장본의 장면·자막이 Cora 결과함에 편집 초안으로 들어갑니다. 렌더한 파일이나 게시 승인이 아닙니다.</p>
   <div className={s.row}><button className={`${s.btn} ${s.primary}`} disabled={!!busy||dirty>0} onClick={()=>act('submit',async()=>{await post({action:'submit-request',confirm:true});setNotice('Cora 결과함에 제출했습니다.');await onChanged();})}>{busy==='submit'?'제출 중…':'결과함에 제출'}</button>{dirty>0&&<span className={s.reason}>저장한 뒤 제출할 수 있어요.</span>}</div>
  </section>}

  <section className={s.panel} aria-label="사실 대조"><h2>브랜드 자료와 대조</h2>
   <p className={s.muted}>가격·시간·날짜·단위가 브랜드 자료와 다르면 알려 줍니다. 고객사 브랜드 지식이 있으면 비워 둬도 됩니다.</p>
   <label className={s.field}>대조할 자료(선택)<textarea value={material} onChange={e=>setMaterial(e.target.value)} placeholder="예: 라떼 4,500원. 평일 11:30~14:00."/></label>
   <div className={s.row}><button className={s.btn} disabled={!!busy||dirty>0} onClick={()=>act('facts',async()=>{const r=await post({action:'fact-check',material});setFindings(r.findings as Finding[]);})}>저장본 대조하기</button>{dirty>0&&<span className={s.reason}>저장한 뒤 대조할 수 있어요.</span>}</div>
   {findings&&(findings.length?<ul>{findings.map((f,i)=><li key={i}><button className={s.btn} onClick={()=>setSel(f.scene)}>#{f.scene+1}</button> {f.value}{f.expected?` → ${f.expected}`:''} · {f.message}</li>)}</ul>:<p className={s.notice}>다른 값을 찾지 못했습니다.</p>)}
  </section>

  <section className={s.panel} aria-label="저장본"><h2>저장본</h2>
   <div className={s.tableWrap}><table className={s.list}><thead><tr><th>저장본</th><th>메모</th><th>시각</th><th></th></tr></thead><tbody>{open.versions.map(v=><tr key={v.version}><td>v{v.version}{v.version===open.meta.version?' (지금)':''}</td><td>{v.note}</td><td>{new Date(v.createdAt).toLocaleString('ko-KR')}</td>
    <td>{v.version!==open.meta.version&&<button className={s.btn} disabled={!!busy||dirty>0} onClick={()=>act('restore',async()=>{await post({action:'restore',version:v.version,expectedVersion:open.meta.version});await onChanged();})}>v{v.version}({v.note})로 되돌리기</button>}</td></tr>)}</tbody></table></div>
  </section>
 </>;
}
