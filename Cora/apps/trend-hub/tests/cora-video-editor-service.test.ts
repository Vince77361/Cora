import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {CoraStore} from '../lib/cora/store';
import {editorState,editorAction,editorFile,ttsAllowance} from '../lib/cora/video/editor-service';
import {syntheticTts} from '../lib/cora/video/tts';
import {releaseDenial} from '../lib/cora/release';

async function setup(){
 const root=await mkdtemp(path.join(tmpdir(),'cora-editor-'));process.env.CORA_DATA_DIR=root;
 const s=new CoraStore(':memory:'),u=s.signup('editor@synthetic.test','synthetic-password'),other=s.signup('other@synthetic.test','synthetic-password');
 return {s,u,other,root,deps:{tts:syntheticTts()},done:async()=>{s.close();await rm(root,{recursive:true,force:true});}};
}
const create=(over:Record<string,unknown>={})=>({action:'create',templateId:'narrated-scenes',title:'평일 점심',values:{brand:'샘플카페 하루'},groups:{beats:[{narration:'평일 점심은 짧죠. 5분이면 받아 가요.'},{narration:'라떼는 4,500원입니다.'}]},...over});

test('the editor lists the four templates with their card line and the owner documents only',async()=>{
 const f=await setup();try{
  const st=editorState(f.s,f.u.id,{});
  assert.deepEqual(st.templates.map(t=>t.id),['tutorial-carousel','quote-carousel','photo-slideshow','narrated-scenes']);
  assert(st.templates.every(t=>t.summary.scenes>0));
  const {doc}=await editorAction(f.s,f.u.id,create(),f.deps) as {doc:{meta:{id:string}}};
  assert.equal(editorState(f.s,f.u.id,{}).docs.length,1);assert.equal(editorState(f.s,f.other.id,{}).docs.length,0);
  assert.throws(()=>editorState(f.s,f.other.id,{id:doc.meta.id}),/찾을 수 없/);
 }finally{await f.done();}
});

test('save, restore and rename go through the version guard',async()=>{
 const f=await setup();try{
  const {doc}=await editorAction(f.s,f.u.id,create(),f.deps) as {doc:{meta:{id:string};doc:{scenes:{headline:string}[]}}};
  const id=doc.meta.id,changed=structuredClone(doc.doc);changed.scenes[0].headline='5분 픽업';
  const saved=await editorAction(f.s,f.u.id,{action:'save',id,expectedVersion:1,doc:changed,note:'편집'},f.deps) as {doc:{meta:{version:number}}};
  assert.equal(saved.doc.meta.version,2);
  await assert.rejects(()=>editorAction(f.s,f.u.id,{action:'save',id,expectedVersion:1,doc:changed},f.deps),/먼저 수정/);
  const restored=await editorAction(f.s,f.u.id,{action:'restore',id,version:1,expectedVersion:2},f.deps) as {doc:{meta:{version:number};doc:{scenes:{headline:string}[]}}};
  assert.equal(restored.doc.meta.version,3);assert.equal(restored.doc.doc.scenes[0].headline,'');
  await editorAction(f.s,f.u.id,{action:'rename',id,title:'점심 영상 v2'},f.deps);
  assert.equal(editorState(f.s,f.u.id,{id}).doc!.meta.title,'점심 영상 v2');
 }finally{await f.done();}
});

test('fact check uses the supplied brand material and reports scene and value',async()=>{
 const f=await setup();try{
  const {doc}=await editorAction(f.s,f.u.id,create(),f.deps) as {doc:{meta:{id:string}}};
  const r=await editorAction(f.s,f.u.id,{action:'fact-check',id:doc.meta.id,material:'라떼 4,000원. 주문 후 5분 안에 픽업.'},f.deps) as {findings:{scene:number;value:string}[]};
  assert(r.findings.some(x=>x.scene===1&&x.value==='4,500원'));
 }finally{await f.done();}
});

test('render needs confirmation and the current saved version, then records a downloadable file (D48, D70)',async()=>{
 const f=await setup();try{
  const {doc}=await editorAction(f.s,f.u.id,create(),f.deps) as {doc:{meta:{id:string}}};const id=doc.meta.id;
  await assert.rejects(()=>editorAction(f.s,f.u.id,{action:'render',id,version:1,kind:'preview'},f.deps),/확인/);
  await assert.rejects(()=>editorAction(f.s,f.u.id,{action:'render',id,version:2,kind:'preview',confirm:true},f.deps),/저장본/);
  const r=await editorAction(f.s,f.u.id,{action:'render',id,version:1,kind:'preview',confirm:true},f.deps) as {render:{id:string;version:number;kind:string;stale:boolean}};
  assert.equal(r.render.version,1);assert.equal(r.render.kind,'preview');assert.equal(r.render.stale,false);
  const file=editorFile(f.s,f.u.id,id,r.render.id,'mp4');assert((await stat(file.path)).size>0);assert.equal(file.type,'video/mp4');
  assert.throws(()=>editorFile(f.s,f.other.id,id,r.render.id,'mp4'),/찾을 수 없/);
  assert.throws(()=>editorFile(f.s,f.u.id,id,r.render.id,'../../etc' as never),/형식/);
  assert.equal(editorState(f.s,f.u.id,{id}).doc!.renders.length,1);
 }finally{await f.done();}
});

test('paid voice is capped per user per day; the synthetic voice is not counted',async()=>{
 const f=await setup();try{
  assert.equal(ttsAllowance(f.s,f.u.id,'synthetic',100000,{CORA_TTS_DAILY_CHARS:'10'}),true);
  assert.equal(ttsAllowance(f.s,f.u.id,'openai',8,{CORA_TTS_DAILY_CHARS:'10'}),true);
  assert.equal(ttsAllowance(f.s,f.u.id,'openai',5,{CORA_TTS_DAILY_CHARS:'10'}),false,'8 + 5 is over the 10-character day limit');
 }finally{await f.done();}
});

test('the first release opens only the editor page and its listed actions',()=>{
 assert.equal(releaseDenial('/video','GET',undefined,'focused'),null);
 assert.equal(releaseDenial('/api/cora/video-editor','GET',undefined,'focused'),null);
 for(const action of ['create','save','restore','rename','fact-check','render'])assert.equal(releaseDenial('/api/cora/video-editor','POST',{action},'focused'),null,action);
 assert.notEqual(releaseDenial('/api/cora/video-editor','POST',{action:'delete-everything'},'focused'),null);
});

test('the editor page is a Cora page, not the legacy operator workspace',async()=>{
 const {isCoraPublicPath}=await import('../lib/cora/legacy-access');
 assert.equal(isCoraPublicPath('/video'),true);
});

test('a new video starts with the latest uploaded music, ducked under the voice, unless music is turned off (F043)',async()=>{
 const f=await setup();try{
  const none=await editorAction(f.s,f.u.id,create(),f.deps) as {doc:{doc:{bgm?:unknown}}};assert.equal(none.doc.doc.bgm,undefined,'no music uploaded yet');
  const {videoStore}=await import('../lib/cora/video/db');
  videoStore().addAudio(f.u.id,{name:'Old Loop',ext:'wav',bytes:10,license:'CC0',source:'test',duration:20});
  const latest=videoStore().addAudio(f.u.id,{name:'New Loop',ext:'mp3',bytes:10,license:'CC0',source:'test',duration:30});
  const v=await editorAction(f.s,f.u.id,create(),f.deps) as {doc:{doc:{bgm?:{file:string;title:string;duck:boolean;volume:number}}}};
  assert.equal(v.doc.doc.bgm?.file,`${latest.id}.mp3`);assert.equal(v.doc.doc.bgm?.title,'New Loop');assert.equal(v.doc.doc.bgm?.duck,true);assert(v.doc.doc.bgm!.volume<.5);
  const off=await editorAction(f.s,f.u.id,create({music:false}),f.deps) as {doc:{doc:{bgm?:unknown}}};assert.equal(off.doc.doc.bgm,undefined);
  assert.equal((await editorAction(f.s,f.other.id,create(),f.deps) as {doc:{doc:{bgm?:unknown}}}).doc.doc.bgm,undefined,'another user never gets my music');
 }finally{await f.done();}
});

test('a voice can be chosen and heard before rendering; the sample counts toward the daily voice limit (F041)',async()=>{
 const f=await setup();try{
  const {validateVideoDoc}=await import('../lib/cora/video/scene-doc');
  const {doc}=await editorAction(f.s,f.u.id,create(),f.deps) as unknown as {doc:{meta:{id:string};doc:Record<string,unknown>}};
  assert.deepEqual(validateVideoDoc({...doc.doc,voice:{name:'nova',speed:1.1}}).voice,{name:'nova',speed:1.1});
  for(const bad of [{name:'robot',speed:1},{name:'nova',speed:2}])assert.throws(()=>validateVideoDoc({...doc.doc,voice:bad}),/목소리|빠르기/);
  const calls:{text:string;voice?:string;speed?:number}[]=[];
  const paid={id:'openai' as const,synthesize:async(text:string,out:string,o:{voice?:string;speed?:number}={})=>{calls.push({text,...o});return syntheticTts().synthesize(text,out);}};
  const r=await editorAction(f.s,f.u.id,{action:'voice-sample',id:doc.meta.id,voice:{name:'coral',speed:.9}},{tts:paid}) as {sample:{text:string;voice:string;audio:string}};
  assert.equal(r.sample.text,'평일 점심은 짧죠.','the first narration sentence is read');assert.equal(r.sample.voice,'coral');
  assert.match(r.sample.audio,/^data:audio\/wav;base64,UklGR/);assert.deepEqual(calls[0],{text:'평일 점심은 짧죠.',voice:'coral',speed:.9});
  process.env.CORA_TTS_DAILY_CHARS='12';
  try{await assert.rejects(()=>editorAction(f.s,f.u.id,{action:'voice-sample',voice:{name:'coral',speed:1}},{tts:paid}),/글자 수/);}finally{delete process.env.CORA_TTS_DAILY_CHARS;}
  assert.equal(releaseDenial('/api/cora/video-editor','POST',{action:'voice-sample'},'focused'),null);
 }finally{await f.done();}
});

test('the render reads narration with the document voice and speed (F041)',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'cora-voice-render-'));try{
  const {renderSceneVideo}=await import('../lib/cora/video/scene-video');
  const seen:{voice?:string;speed?:number}[]=[];
  const tts={id:'synthetic' as const,synthesize:async(t:string,out:string,o:{voice?:string;speed?:number}={})=>{seen.push(o);return syntheticTts().synthesize(t,out);}};
  await renderSceneVideo({ratio:'9:16',font:'pretendard',brand:'샘플카페 하루',accent:'#205b4a',captionStyle:'basic',transition:'cut',voice:{name:'sage',speed:1.2},
   scenes:[{id:'a',headline:'점심',body:'',captions:[],narration:'평일 점심은 짧죠.',motion:'none',seconds:2},{id:'b',headline:'라떼',body:'',captions:[{start:0,end:1,text:'라떼'}],narration:'',motion:'none',seconds:1}]},{dir,tts,preview:true});
  assert.deepEqual(seen[0],{voice:'sage',speed:1.2});
 }finally{await rm(dir,{recursive:true,force:true});}
});
