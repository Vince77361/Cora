import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const runtime=process.env.CORA_HTTP_RUNTIME!,out=process.env.CORA_HTTP_EVIDENCE!,data=process.env.CORA_DATA_DIR!;
assert.equal(runtime,'/Users/boramlim/.local/state/cora/private-checks/claude-settlement-audit-2026-10-13/integration-runtime');
assert.ok(out?.startsWith('/Users/boramlim/.local/state/cora/private-checks/s152-'));
assert.equal(data,path.join(out,'synthetic-data'));
assert.deepEqual([process.env.CORA_PRODUCT_MODE,process.env.CORA_GATEWAY,process.env.CORA_GATEWAY_OFFLINE,process.env.CORA_SCHEDULER,process.env.CORA_SCHEDULER_AI],['focused','offline','1','0','0']);
assert.ok(!process.env.CORA_IG_APP_ID&&!process.env.CORA_IG_APP_SECRET&&!process.env.CORA_SECRET_KEY&&!process.env.CORA_ORIGIN);
const {store}=await import(pathToFileURL(path.join(runtime,'lib/cora/store.ts')).href);
const {AdCreativeStore}=await import(pathToFileURL(path.join(runtime,'lib/cora/ad-creative.ts')).href);
const {requestAdMessages}=await import(pathToFileURL(path.join(runtime,'lib/cora/ad-message-request.ts')).href);
const {SkillIdentityError}=await import(pathToFileURL(path.join(runtime,'lib/cora/client-skill-request.ts')).href);
const base='http://127.0.0.1:3212',s=store(),digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function snapshot(){
 return s.module('s152-readonly-snapshot',(db:any)=>()=>{
  const schema=db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
  const tables:Record<string,{count:number;sha256:string}>={};
  for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()){
   const rows=db.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'"').all().map((r:any)=>JSON.stringify(r)).sort();
   tables[name]={count:rows.length,sha256:digest(rows)};
  }
  return {schema,tables};
 })();
}
const cases:any[]=[],requests:any[]=[];
let cookie='',role='owner';
async function http(url:string,init:RequestInit={}){
 assert.ok(url.startsWith('/api/cora/'));
 const method=init.method??'GET';
 assert.ok(method==='GET'||(method==='DELETE'&&url==='/api/cora/session'));
 const response=await fetch(base+url,{...init,headers:{...Object.fromEntries(new Headers(init.headers)),Cookie:cookie,Origin:base}});
 requests.push({case:active,url,method,status:response.status,role});
 return response;
}
let active='setup';
try{
 const users=s.module('s152-readonly-users',(db:any)=>db.prepare('SELECT id,email FROM users ORDER BY rowid').all());
 const owner=users.find((u:any)=>u.email==='direct-owner@ad.test'),other=users.find((u:any)=>u.email==='direct-other@ad.test');
 assert.ok(owner&&other);assert.equal(users.length,2);
 const client=s.clients.list(owner.id).find((c:any)=>c.name==='合成' || c.name==='합성 브리프 광고')!;
 assert.ok(client);
 const ads=s.module('ad-creative',(db:any)=>new AdCreativeStore(db)).forClient(client.id).results(owner.id);
 assert.equal(ads.length,3);
 const original=JSON.stringify(ads),seed=snapshot();
 assert.equal(seed.tables.sessions.count,0);
 const ownerToken=s.createSession(owner.id),otherToken=s.createSession(other.id);
 const session=(who:'owner'|'other')=>{role=who;cookie='cora_session='+(who==='owner'?ownerToken:otherToken);};
 const before=snapshot();assert.deepEqual(seed.schema,before.schema);
 for(const name of Object.keys(seed.tables))if(name!=='sessions')assert.deepEqual(before.tables[name],seed.tables[name],name);
 assert.equal(before.tables.sessions.count,2);
 writeFileSync(path.join(out,'http-before.json'),JSON.stringify(before,null,2));
 async function check(name:string,fn:()=>Promise<void>){
  active=name;session('owner');const start=requests.length;await fn();
  const rows=requests.slice(start);cases.push({name,passed:true,requests:rows.length,GET:rows.filter(r=>r.method==='GET').length,DELETE:rows.filter(r=>r.method==='DELETE').length,statuses:rows.map(r=>r.status)});
  writeFileSync(path.join(out,'http-progress.json'),JSON.stringify({cases,requests},null,2));
 }
 const run=(result:any,actor=owner.id,fetcher=http,current=()=>true,signal=new AbortController().signal)=>
  requestAdMessages(actor,client.id,result,{fetcher,current,signal});
 for(const [i,result] of ads.entries())await check('stored result '+i+' current/history exact',async()=>{
  const beforeText=JSON.stringify(result),start=requests.length,v=await run(result);
  assert.ok(v);assert.equal(v.resultId,result.id);assert.equal(v.createdAt,result.createdAt);
  assert.equal(v.performanceEvidence,'not-assessed');assert.equal(v.pairs.length,3);
  assert.deepEqual(v.pairs.map((p:any)=>[p.beforeIndex,p.afterIndex]),[[0,1],[0,2],[1,2]]);
  for(const p of v.pairs){
   assert.equal(p.labels.before,result.concepts[p.beforeIndex].concept.name);
   assert.equal(p.labels.after,result.concepts[p.afterIndex].concept.name);
   assert.equal(p.ratio.before,result.concepts[p.beforeIndex].draft.design.ratio);
   assert.equal(p.ratio.after,result.concepts[p.afterIndex].draft.design.ratio);
   assert.equal(p.performanceEvidence,'not-assessed');
  }
  assert.equal(JSON.stringify(result),beforeText);
  assert.deepEqual(requests.slice(start).map(r=>r.url),['/api/cora/session','/api/cora/ad-creative?clientId='+client.id,'/api/cora/session','/api/cora/ad-creative?clientId='+client.id,'/api/cora/session']);
 });
 await check('other active session rejects expected owner',async()=>{session('other');await assert.rejects(run(ads[0]),SkillIdentityError);});
 await check('other actor cannot read owner client',async()=>{
  session('other');const start=requests.length;await assert.rejects(run(ads[0],other.id),/저장 광고안/);
  assert.deepEqual(requests.slice(start).map(r=>r.status),[200,404,200]);
 });
 await check('same ID changed local body rejected against saved original',async()=>{
  const changed=structuredClone(ads[0]);changed.concepts[0].draft.caption+=' 확인되지 않은 수정';
  await assert.rejects(run(changed),/바뀌었습니다/);
 });
 for(const step of [2,4])await check('actor changes after stored response '+step,async()=>{
  let n=0;
  await assert.rejects(run(ads[0],owner.id,async(url:string,init:RequestInit)=>{const r=await http(url,init);if(++n===step)session('other');return r;}),SkillIdentityError);
  assert.equal(n,step+1);
 });
 await check('changed current input discards real pending response',async()=>{
  let live=true;assert.equal(await run(ads[0],owner.id,async(url:string,init:RequestInit)=>{const r=await http(url,init);live=false;return r;},()=>live),null);
 });
 await check('abort after real response discards result',async()=>{
  const controller=new AbortController();
  assert.equal(await run(ads[0],owner.id,async(url:string,init:RequestInit)=>{const r=await http(url,init);controller.abort();return r;},()=>true,controller.signal),null);
 });
 await check('same selected object mutated after real response is discarded',async()=>{
  const chosen=structuredClone(ads[0]);let n=0;
  assert.equal(await run(chosen,owner.id,async(url:string,init:RequestInit)=>{const r=await http(url,init);if(++n===3)chosen.concepts[0].draft.caption+=' 변경';return r;}),null);
 });
 await check('late forbidden response discarded after context change',async()=>{
  let live=true,n=0;
  assert.equal(await run(ads[0],owner.id,async(url:string,init:RequestInit)=>{if(n===1)session('other');const r=await http(url,init);if(++n===2)live=false;return r;},()=>live),null);
  assert.equal(requests.at(-1).status,404);
 });
 const readAfter=snapshot();assert.deepEqual(readAfter,before);
 assert.equal(JSON.stringify(s.module('ad-creative',(db:any)=>new AdCreativeStore(db)).forClient(client.id).results(owner.id)),original);
 writeFileSync(path.join(out,'http-read-after.json'),JSON.stringify(readAfter,null,2));
 await check('explicit owner logout makes next fresh session reject',async()=>{
  const r=await http('/api/cora/session',{method:'DELETE'});assert.equal(r.status,200);assert.equal((await r.json()).ok,true);
  await assert.rejects(run(ads[0]),SkillIdentityError);
 });
 await check('cleanup other test session',async()=>{
  session('other');const r=await http('/api/cora/session',{method:'DELETE'});assert.equal(r.status,200);assert.equal((await r.json()).ok,true);
 });
 const after=snapshot();assert.deepEqual(after,seed);
 assert.equal(JSON.stringify(s.module('ad-creative',(db:any)=>new AdCreativeStore(db)).forClient(client.id).results(owner.id)),original);
 writeFileSync(path.join(out,'http-after.json'),JSON.stringify(after,null,2));
 const proof={stage:'S152',cases,requests,passed:cases.length,GET:requests.filter(r=>r.method==='GET').length,DELETE:requests.filter(r=>r.method==='DELETE').length,POST:0,HTTPLogin:0,HTTPSignup:0,methodSessions:2,seedUsersReused:2,seedAdsReused:3,initialTables:Object.keys(before.tables).length,initialSchema:before.schema.length,readingAllTablesAndSchemaExact:true,finalSeedAllTablesAndSchemaExact:true,oldAdsProjectsRevisionsBriefsFullRowExact:true,requestBodiesChanged:0,newFixtureAds:0,providerAI:0,FFmpeg:0,browser:false,realBrowserCookieRace:false,notes:'Node real HTTP adapter deliberately changes its cookie selection after actual responses. It is not a browser cookie race. Full-row digests compare every initialized table; raw user/session rows and cookie values are never exported.'};
 writeFileSync(path.join(out,'http-proof.json'),JSON.stringify(proof,null,2));
 console.log(JSON.stringify({passed:proof.passed,GET:proof.GET,DELETE:proof.DELETE,POST:0,tables:proof.initialTables,schema:proof.initialSchema,allReadExact:true,finalSeedExact:true,browser:false,providerAI:0}));
}finally{s.close();}
