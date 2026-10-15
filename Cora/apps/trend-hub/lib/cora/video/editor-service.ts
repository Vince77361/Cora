import path from 'node:path';
import {stat} from 'node:fs/promises';
import type {CoraStore} from '../store';
import {strategyModule} from '../strategy';
import {STARTER_TEMPLATES} from './starter-templates';
import {templateSummary} from './video-template';
import {VideoEditorStore,docFromTemplate} from './editor-store';
import {validateVideoDoc} from './scene-doc';
import {checkFacts} from './fact-check';
import {renderSceneVideo} from './scene-video';
import {dataRoot,safeId,userVideoDir} from './paths';
import {videoStore} from './db';
import {withUserLock} from './lock';
import type {TtsProvider} from './tts';

/** Server side of the video editor page: templates, versioned documents, fact check and renders. */
export const editorModule=(s:CoraStore)=>s.module('video-editor',db=>new VideoEditorStore(db));
const usageTable=(s:CoraStore)=>s.module('video-editor-tts-usage',db=>{db.exec('CREATE TABLE IF NOT EXISTS cora_video_tts_usage(user_id TEXT NOT NULL,day TEXT NOT NULL,chars INTEGER NOT NULL,PRIMARY KEY(user_id,day))');return db;});
const str=(v:unknown,label:string)=>{if(typeof v!=='string'||!v.trim()||v.length>200)throw new Error(`${label}을 확인해 주세요.`);return v.trim();};
const int=(v:unknown,label:string)=>{if(!Number.isInteger(v)||(v as number)<1)throw new Error(`${label}을 확인해 주세요.`);return v as number;};

export function editorState(s:CoraStore,user:string,q:{id?:string;clientId?:string|null}){
 const m=editorModule(s);
 const templates=STARTER_TEMPLATES.map(t=>({...t,summary:templateSummary(t)}));
 const docs=m.list(user,q.clientId===undefined?undefined:q.clientId);
 if(!q.id)return {templates,docs,doc:null};
 const got=m.get(user,q.id);if(!got)throw new Error('영상 문서를 찾을 수 없습니다.');
 return {templates,docs,doc:{...got,versions:m.versions(user,q.id),renders:m.renders(user,q.id).map(({dir:_dir,...r})=>r)}};
}

/** Paid voice characters per user per day (CORA_TTS_DAILY_CHARS, default 20,000). The synthetic voice is free and uncounted. */
export function ttsAllowance(s:CoraStore,user:string,provider:TtsProvider['id'],chars:number,env:Record<string,string|undefined>=process.env){
 if(provider==='synthetic')return true;
 const limit=Number(env.CORA_TTS_DAILY_CHARS??20000),day=new Date().toISOString().slice(0,10),db=usageTable(s);
 const used=(db.prepare('SELECT chars FROM cora_video_tts_usage WHERE user_id=? AND day=?').get(user,day) as {chars:number}|undefined)?.chars??0;
 if(used+chars>limit)return false;
 db.prepare('INSERT INTO cora_video_tts_usage VALUES (?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET chars=chars+excluded.chars').run(user,day,chars);
 return true;
}

function clientMaterial(s:CoraStore,user:string,clientId:string|null){
 if(!clientId)return '';
 return s.withClientAccess(user,clientId,owner=>strategyModule(s).profile(owner,clientId).draft.knowledge.filter(k=>k.enabled).map(k=>k.title+'\n'+k.text).join('\n\n'));
}

export async function editorAction(s:CoraStore,user:string,b:Record<string,unknown>,deps:{tts:TtsProvider}){
 const m=editorModule(s);
 const view=(id:string)=>({doc:editorState(s,user,{id}).doc});
 switch(b.action){
  case 'create':{
   const t=STARTER_TEMPLATES.find(x=>x.id===b.templateId);if(!t)throw new Error('템플릿을 골라 주세요.');
   const clientId=b.clientId===undefined||b.clientId===null||b.clientId===''?null:str(b.clientId,'고객사');
   if(clientId)s.withClientAccess(user,clientId,owner=>{if(owner!==user)throw new Error('소유자만 영상을 만들 수 있습니다.');});
   const values=(b.values&&typeof b.values==='object'?b.values:{}) as Record<string,string>,groups=(b.groups&&typeof b.groups==='object'?b.groups:{}) as Record<string,Record<string,string>[]>;
   const {id}=m.create(user,clientId,str(b.title,'영상 제목'),t.id,docFromTemplate(t,values,groups));return view(id);
  }
  case 'save':{const id=str(b.id,'영상 문서');m.save(user,id,int(b.expectedVersion,'불러온 버전'),validateVideoDoc(b.doc),typeof b.note==='string'?b.note:'편집');return view(id);}
  case 'restore':{const id=str(b.id,'영상 문서');m.restore(user,id,int(b.version,'되돌릴 버전'),int(b.expectedVersion,'불러온 버전'));return view(id);}
  case 'rename':{const id=str(b.id,'영상 문서');m.rename(user,id,str(b.title,'영상 제목'));return view(id);}
  case 'fact-check':{
   const id=str(b.id,'영상 문서'),got=m.get(user,id);if(!got)throw new Error('영상 문서를 찾을 수 없습니다.');
   const material=typeof b.material==='string'&&b.material.trim()?b.material.slice(0,60000):clientMaterial(s,user,got.meta.clientId);
   if(!material.trim())throw new Error('대조할 브랜드 자료가 없습니다. 브랜드 지식에 자료를 넣거나 대조할 글을 붙여 넣어 주세요.');
   return {findings:checkFacts(got.doc,material)};
  }
  case 'render':{
   if(b.confirm!==true)throw new Error('렌더를 확인해 주세요.');
   const id=str(b.id,'영상 문서'),got=m.get(user,id);if(!got)throw new Error('영상 문서를 찾을 수 없습니다.');
   if(b.version!==got.meta.version)throw new Error(`저장본 v${got.meta.version} 기준으로만 렌더합니다. 저장한 뒤 다시 눌러 주세요.`);
   const kind=b.kind==='final'?'final':'preview',doc=got.doc;
   const chars=doc.scenes.reduce((n,x)=>n+x.narration.length,0);
   if(chars&&!ttsAllowance(s,user,deps.tts.id,chars))throw new Error('오늘 쓸 수 있는 음성 합성 글자 수를 넘었습니다. 내일 다시 시도하거나 낭독을 줄여 주세요.');
   if(doc.bgm&&!videoStore().getAudio(user,doc.bgm.file.replace(/\.[a-z0-9]+$/,'')))throw new Error('배경음악을 찾을 수 없습니다. 음악을 다시 골라 주세요.');
   return withUserLock(user,async()=>{
    const dir=path.join(dataRoot(),safeId(user),'video','editor',safeId(id),`v${got.meta.version}-${kind}-${Date.now()}`);
    const r=await renderSceneVideo(doc,{dir,tts:deps.tts,preview:kind==='preview',musicDir:userVideoDir(user,'audio')});
    const rid=m.addRender(user,id,{version:got.meta.version,kind,seconds:r.seconds,dir,bytes:(await stat(r.file)).size});
    const {dir:_dir,...render}=m.render(user,id,rid)!;
    return {render,scenes:r.scenes.map(x=>({id:x.id,seconds:x.seconds,captions:x.captions}))};
   });
  }
  default:throw new Error('지원하지 않는 작업입니다.');
 }
}

const FILES={mp4:{name:'preview.mp4',final:'video.mp4',type:'video/mp4'},srt:{name:'captions.srt',final:'captions.srt',type:'application/x-subrip; charset=utf-8'},manifest:{name:'manifest.json',final:'manifest.json',type:'application/json'}} as const;
/** Path of a rendered file owned by this user. Only the three known file kinds can be named. */
export function editorFile(s:CoraStore,user:string,id:string,renderId:string,kind:keyof typeof FILES){
 const f=FILES[kind];if(!f||!Object.hasOwn(FILES,kind))throw new Error('받을 파일 형식을 확인해 주세요.');
 const r=editorModule(s).render(user,id,renderId);if(!r)throw new Error('렌더 파일을 찾을 수 없습니다.');
 return {path:path.join(r.dir,r.kind==='final'?f.final:f.name),type:f.type,filename:`cora-video-v${r.version}-${r.kind}.${kind==='manifest'?'json':kind}`};
}
