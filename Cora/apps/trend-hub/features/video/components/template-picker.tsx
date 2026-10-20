// 템플릿 카드와 옵션 입력 화면.
'use client';
import {useState} from 'react';
import s from './editor.module.css';
import type {VideoTemplate,TemplateField} from '@/features/video/utils/video-template';
import {textLimit} from '@/features/video/utils/editing';
import {resizeImage} from '@/features/video/utils/upload';

export type TemplateCard=VideoTemplate&{summary:{seconds:number;scenes:number;photos:number;texts:number;voice:boolean}};
type Input={templateId:string;title:string;values:Record<string,string>;groups:Record<string,Record<string,string>[]>;music:boolean};

export function Counter({value,max}:{value:string;max?:number}){const l=textLimit(value,max);return <span className={`${s.count} ${l.over?s.over:''}`}>{l.max?`${l.count}/${l.max}자`:`${l.count}자`}{l.over?' · 길면 글자가 작아질 수 있어요':''}</span>;}

function FieldInput({f,value,onChange}:{f:TemplateField;value:string;onChange:(v:string)=>void}){
 const [err,setErr]=useState('');
 const label=<>{f.label}{f.required?' *':''}</>;
 if(f.type==='color')return <label className={s.field}>{label}<input type="color" value={value||f.default||'#205b4a'} onChange={e=>onChange(e.target.value)}/></label>;
 if(f.type==='choice')return <label className={s.field}>{label}<select value={value} onChange={e=>onChange(e.target.value)}><option value="">선택</option>{f.options!.map(o=><option key={o}>{o}</option>)}</select></label>;
 if(f.type==='image')return <label className={s.field}>{label}{value&&<span className={s.badge}>사진 있음</span>}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{setErr('');onChange(await resizeImage(file));}catch(x){setErr((x as Error).message);}}}/>{err&&<span className={s.reason}>{err}</span>}</label>;
 return <label className={s.field}>{label}{f.type==='longtext'?<textarea value={value} onChange={e=>onChange(e.target.value)}/>:<input value={value} onChange={e=>onChange(e.target.value)}/>}<Counter value={value} max={f.maxChars}/></label>;
}

/** D115 한 줄이 있는 템플릿 카드, 그다음 템플릿의 옵션(D45: 요청은 한 줄, 자세한 것은 아래). */
export function TemplatePicker({templates,busy,onCreate,photoLibrary}:{templates:TemplateCard[];busy:boolean;onCreate:(i:Input)=>void;photoLibrary?:number}){
 const [picked,setPicked]=useState<TemplateCard|null>(null),[title,setTitle]=useState(''),[values,setValues]=useState<Record<string,string>>({}),[groups,setGroups]=useState<Record<string,Record<string,string>[]>>({}),[music,setMusic]=useState(true);
 const choose=(t:TemplateCard)=>{setPicked(t);setTitle(t.name);setValues({});setGroups(Object.fromEntries(t.repeatGroups.map(g=>[g.key,Array.from({length:Math.max(g.min,Math.min(g.default,2))},()=>({}))])));};
 return <>
  <section className={s.panel}><h2>1. 템플릿 고르기</h2>
   <div className={s.grid}>{templates.map(t=><button key={t.id} className={s.cardBtn} aria-pressed={picked?.id===t.id} style={photoLibrary!==undefined&&t.summary.photos>photoLibrary?{opacity:.6}:undefined} onClick={()=>choose(t)}>
    <b>{t.name}</b><span className={s.muted}>{t.description}</span>
    <span>약 {t.summary.seconds}초 · 장면 {t.summary.scenes} · 사진 {t.summary.photos}장 · 글 {t.summary.texts}개</span>{photoLibrary!==undefined&&t.summary.photos>photoLibrary&&<span className={s.muted}>사진 {t.summary.photos-photoLibrary}장 더 필요 · 자료함 {photoLibrary}장</span>}
    <span className={s.row}><span className={s.badge}>{t.ratio}</span>{t.voice&&<span className={s.badge}>낭독 음성</span>}</span>
   </button>)}</div>
  </section>
  {picked&&<section className={s.panel}><h2>2. {picked.name} 내용 채우기</h2>
   <p className={s.muted}>칸을 비우면 AI가 대신 채우지 않습니다. 쓴 글만 영상에 들어갑니다.</p>
   <label className={s.field}>영상 제목(목록에 보이는 이름)<input value={title} maxLength={80} onChange={e=>setTitle(e.target.value)}/></label>
   <div className={s.grid}>{picked.fields.map(f=><FieldInput key={f.key} f={f} value={values[f.key]??''} onChange={v=>setValues({...values,[f.key]:v})}/>)}</div>
   {picked.repeatGroups.map(g=>{const items=groups[g.key]??[];return <div key={g.key} className={s.panel}>
    <h3>{g.label} ({items.length}/{g.max})</h3>
    {items.map((item,i)=><div key={i} className={s.panel}><div className={s.row}><b>{g.label} {i+1}</b><button className={`${s.btn} ${s.danger}`} disabled={items.length<=g.min} onClick={()=>setGroups({...groups,[g.key]:items.filter((_,k)=>k!==i)})}>빼기</button></div>
     <div className={s.grid}>{g.fields.map(f=><FieldInput key={f.key} f={f} value={item[f.key]??''} onChange={v=>setGroups({...groups,[g.key]:items.map((x,k)=>k===i?{...x,[f.key]:v}:x)})}/>)}</div></div>)}
    <button className={s.btn} disabled={items.length>=g.max} onClick={()=>setGroups({...groups,[g.key]:[...items,{}]})}>{g.label} 더하기</button>
   </div>;})}
   <label className={s.row}><input type="checkbox" checked={music} onChange={e=>setMusic(e.target.checked)}/>내가 올린 최근 음악을 배경음악으로 넣기 (말할 때 자동으로 낮춤)</label>
   <div className={s.row}><button className={`${s.btn} ${s.primary}`} disabled={busy||!title.trim()} onClick={()=>onCreate({templateId:picked.id,title,values,groups,music})}>{busy?'만드는 중…':'이 내용으로 영상 초안 만들기'}</button><span className={s.muted}>초안은 저장본 v1이 되고, 편집 화면에서 고친 뒤 렌더합니다.</span></div>
  </section>}
 </>;
}
