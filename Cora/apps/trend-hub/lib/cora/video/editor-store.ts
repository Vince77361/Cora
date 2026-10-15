import type {DatabaseSync} from 'node:sqlite';
import type {ExportSettings} from './export-settings';
import {randomUUID} from 'node:crypto';
import {VersionConflict} from './db';
import {fillVideoTemplate,VOICE_SCENE_ESTIMATE,type VideoTemplate} from './video-template';
import {validateVideoDoc,captionsFromText,type VideoDoc,type VideoScene} from './scene-doc';
import {estimateNarrationSeconds} from './narration';

/** Builds an editable document from a template and its values (D91 → D93/D98). Voice scenes get an estimated length until rendered. */
export function docFromTemplate(t:VideoTemplate,values:Record<string,string>,groups:Record<string,Record<string,string>[]>):VideoDoc{
 const filled=fillVideoTemplate(t,values,groups),colorField=t.fields.find(f=>f.type==='color');
 const accent=(colorField&&values[colorField.key]?.trim())||colorField?.default||'#205b4a';
 const scenes:VideoScene[]=filled.map(f=>{
  const narration=t.voice?f.narration:'';
  const seconds=f.seconds==='voice'?Math.min(30,Math.max(VOICE_SCENE_ESTIMATE,Math.ceil(estimateNarrationSeconds(narration)+1))):f.seconds;
  const scene:VideoScene={id:f.id,headline:f.headline,body:f.body,captions:captionsFromText(f.caption,seconds),narration,motion:f.motion,seconds};
  if(f.image)scene.image=f.image;
  if(!f.image)scene.background=f.background??accent;
  return scene;
 });
 const brand=values.brand?.trim()||t.name;
 return validateVideoDoc({ratio:t.ratio,font:'pretendard',brand,accent,captionStyle:t.captionStyle,transition:t.transition,scenes});
}

export interface Handoff {clientId:string;requestId:string;requestVersion:number;leaseId:string;leaseVersion:number;index:number;count:number}
export interface VideoDocMeta {id:string;clientId:string|null;title:string;templateId:string;version:number;createdAt:string;updatedAt:string;handoff?:Handoff}
export interface RenderRow {id:string;version:number;kind:'preview'|'final';seconds:number;dir:string;bytes:number;createdAt:string;stale:boolean;export?:ExportSettings}
const MAX_DOC_BYTES=30*1024*1024;

/** D57 versioned video documents and D70 render history; every read and write is scoped by user. */
export class VideoEditorStore {
 constructor(private db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS cora_video_docs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT,title TEXT NOT NULL,template_id TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,handoff TEXT);
   CREATE TABLE IF NOT EXISTS cora_video_doc_versions(doc_id TEXT NOT NULL REFERENCES cora_video_docs(id) ON DELETE CASCADE,version INTEGER NOT NULL,doc TEXT NOT NULL,note TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(doc_id,version));
   CREATE TABLE IF NOT EXISTS cora_video_doc_renders(id TEXT PRIMARY KEY,doc_id TEXT NOT NULL REFERENCES cora_video_docs(id) ON DELETE CASCADE,user_id TEXT NOT NULL,version INTEGER NOT NULL,kind TEXT NOT NULL,seconds REAL NOT NULL,dir TEXT NOT NULL,bytes INTEGER NOT NULL,created TEXT NOT NULL);`);
  // Tables made before the production handoff link existed get the column added in place.
  if(!(db.prepare('PRAGMA table_info(cora_video_docs)').all() as {name:string}[]).some(c=>c.name==='handoff'))db.exec('ALTER TABLE cora_video_docs ADD COLUMN handoff TEXT');
  if(!(db.prepare('PRAGMA table_info(cora_video_doc_renders)').all() as {name:string}[]).some(c=>c.name==='export'))db.exec('ALTER TABLE cora_video_doc_renders ADD COLUMN export TEXT');
 }
 private meta(user:string,id:string){
  const r=this.db.prepare('SELECT id,client_id,title,template_id,version,created,updated,handoff FROM cora_video_docs WHERE id=? AND user_id=?').get(id,user) as {id:string;client_id:string|null;title:string;template_id:string;version:number;created:string;updated:string;handoff:string|null}|undefined;
  if(!r)return null;
  const m:VideoDocMeta={id:r.id,clientId:r.client_id,title:r.title,templateId:r.template_id,version:r.version,createdAt:r.created,updatedAt:r.updated};
  if(r.handoff)m.handoff=JSON.parse(r.handoff);return m;
 }
 private must(user:string,id:string){const m=this.meta(user,id);if(!m)throw new Error('영상 문서를 찾을 수 없습니다.');return m;}
 private text(doc:VideoDoc){const t=JSON.stringify(validateVideoDoc(doc));if(Buffer.byteLength(t)>MAX_DOC_BYTES)throw new Error('영상 문서가 너무 큽니다. 사진 크기를 줄여 주세요.');return t;}
 create(user:string,clientId:string|null,title:string,templateId:string,doc:VideoDoc,handoff?:Handoff){
  if(!title.trim()||title.length>80)throw new Error('영상 제목은 1~80자입니다.');
  const id=randomUUID(),now=new Date().toISOString(),body=this.text(doc);
  this.db.prepare('INSERT INTO cora_video_docs VALUES (?,?,?,?,?,1,?,?,?)').run(id,user,clientId,title.trim(),templateId,now,now,handoff?JSON.stringify(handoff):null);
  this.db.prepare('INSERT INTO cora_video_doc_versions VALUES (?,1,?,?,?)').run(id,body,'템플릿으로 만듦',now);
  return {id,version:1};
 }
 get(user:string,id:string){const m=this.meta(user,id);if(!m)return null;return {meta:m,doc:this.version(user,id,m.version)};}
 version(user:string,id:string,version:number):VideoDoc{
  this.must(user,id);const r=this.db.prepare('SELECT doc FROM cora_video_doc_versions WHERE doc_id=? AND version=?').get(id,version) as {doc:string}|undefined;
  if(!r)throw new Error('그 버전을 찾을 수 없습니다.');return JSON.parse(r.doc);
 }
 versions(user:string,id:string){this.must(user,id);return (this.db.prepare('SELECT version,note,created FROM cora_video_doc_versions WHERE doc_id=? ORDER BY version DESC').all(id) as {version:number;note:string;created:string}[]).map(v=>({version:v.version,note:v.note,createdAt:v.created}));}
 list(user:string,clientId?:string|null){return (this.db.prepare('SELECT id FROM cora_video_docs WHERE user_id=? ORDER BY updated DESC').all(user) as {id:string}[]).map(r=>this.meta(user,r.id)!).filter(m=>clientId===undefined||m.clientId===clientId);}
 save(user:string,id:string,expected:number,doc:VideoDoc,note:string){
  const m=this.must(user,id);if(m.version!==expected)throw new VersionConflict(m.version);
  const body=this.text(doc),now=new Date().toISOString(),version=m.version+1;
  this.db.exec('BEGIN IMMEDIATE');
  try{this.db.prepare('INSERT INTO cora_video_doc_versions VALUES (?,?,?,?,?)').run(id,version,body,note.slice(0,40)||'편집',now);
   const r=this.db.prepare('UPDATE cora_video_docs SET version=?,updated=? WHERE id=? AND user_id=? AND version=?').run(version,now,id,user,expected);
   if(r.changes!==1)throw new VersionConflict(this.must(user,id).version);this.db.exec('COMMIT');}
  catch(e){this.db.exec('ROLLBACK');throw e;}
  return {version};
 }
 /** Documents of this user linked to one handoff request, in request order. */
 linked(user:string,requestId:string){return this.list(user).filter(m=>m.handoff?.requestId===requestId).sort((a,b)=>a.handoff!.index-b.handoff!.index);}
 setLease(user:string,id:string,leaseId:string,leaseVersion:number){const m=this.must(user,id);if(!m.handoff)throw new Error('제작 요청과 연결되지 않은 영상입니다.');this.db.prepare('UPDATE cora_video_docs SET handoff=? WHERE id=? AND user_id=?').run(JSON.stringify({...m.handoff,leaseId,leaseVersion}),id,user);}
 restore(user:string,id:string,target:number,expected:number){return this.save(user,id,expected,this.version(user,id,target),`v${target}로 되돌림`);}
 rename(user:string,id:string,title:string){this.must(user,id);if(!title.trim()||title.length>80)throw new Error('영상 제목은 1~80자입니다.');this.db.prepare('UPDATE cora_video_docs SET title=? WHERE id=? AND user_id=?').run(title.trim(),id,user);}
 addRender(user:string,id:string,r:{version:number;kind:'preview'|'final';seconds:number;dir:string;bytes:number;export?:ExportSettings}){
  this.must(user,id);const rid=randomUUID();this.db.prepare('INSERT INTO cora_video_doc_renders(id,doc_id,user_id,version,kind,seconds,dir,bytes,created,export) VALUES (?,?,?,?,?,?,?,?,?,?)').run(rid,id,user,r.version,r.kind,r.seconds,r.dir,r.bytes,new Date().toISOString(),r.export?JSON.stringify(r.export):null);return rid;
 }
 renders(user:string,id:string):RenderRow[]{
  const m=this.meta(user,id);if(!m)return [];
  return (this.db.prepare('SELECT id,version,kind,seconds,dir,bytes,created,export FROM cora_video_doc_renders WHERE doc_id=? AND user_id=? ORDER BY created DESC').all(id,user) as {id:string;version:number;kind:'preview'|'final';seconds:number;dir:string;bytes:number;created:string;export:string|null}[])
   .map(r=>({id:r.id,version:r.version,kind:r.kind,seconds:r.seconds,dir:r.dir,bytes:r.bytes,createdAt:r.created,stale:r.version!==m.version,...(r.export?{export:JSON.parse(r.export) as ExportSettings}:{})}));
 }
 render(user:string,id:string,renderId:string){return this.renders(user,id).find(r=>r.id===renderId)??null;}
}
