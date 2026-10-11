import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadSavedExport,savedExportUrl,type SavedExportScope} from '../lib/cora/saved-export-download';
const scope:SavedExportScope={actorId:'actor-1',clientId:'brand-1',projectId:'project-1',version:2};
const bytes=new Uint8Array([80,75,3,4,1,2]);
const pack=(options:Partial<{type:string;name:string;bytes:Uint8Array}>={})=>new Response(options.bytes??bytes,{headers:{'Content-Type':options.type??'application/zip','Content-Disposition':`attachment; filename="${options.name??'cora-project-1-v2-svg.zip'}"`}});
const session=(id:string|null)=>new Response(JSON.stringify({user:id?{id}:null}),{headers:{'Content-Type':'application/json'}});
function harness(responses:Array<Response|Promise<Response>>,current=()=>true){const calls:string[]=[],saved:Array<{bytes:ArrayBuffer;filename:string}>=[];return {calls,saved,options:{signal:new AbortController().signal,current,save:(bytes:ArrayBuffer,filename:string)=>saved.push({bytes,filename}),fetcher:(async(input)=>{calls.push(String(input));return await responses.shift()!;}) as typeof fetch}};}
test('saved file URL contains only explicit scope and exact positive saved version',()=>{
 const u=new URL(savedExportUrl(scope),'http://local');assert.equal(u.pathname,'/api/cora/production-export');assert.deepEqual([...u.searchParams.keys()].sort(),['actorId','clientId','projectId','version']);assert.equal(u.searchParams.get('version'),'2');
 for(const v of [0,-1,1.5,NaN,Infinity])assert.throws(()=>savedExportUrl({...scope,version:v}));assert.throws(()=>savedExportUrl({...scope,projectId:'x&token=secret'}));
});
test('explicit download checks matching ZIP identity and current session before delivering exact bytes',async()=>{
 const h=harness([pack(),session(scope.actorId)]);assert.equal(await downloadSavedExport(scope,h.options),true);assert.equal(h.calls.length,2);assert.equal(h.calls[1],'/api/cora/session');assert.equal(h.saved[0].filename,'cora-project-1-v2-svg.zip');assert.deepEqual(new Uint8Array(h.saved[0].bytes),bytes);
});
test('stale-version error is shown without a download or automatic retry',async()=>{
 const h=harness([new Response(JSON.stringify({error:'저장 버전이 바뀌었습니다.'}),{status:409})]);await assert.rejects(downloadSavedExport(scope,h.options),/저장 버전/);assert.equal(h.calls.length,1);assert.equal(h.saved.length,0);
});
test('wrong type, filename or non-ZIP bytes never trigger file delivery',async()=>{
 for(const response of [pack({type:'text/html'}),pack({name:'cora-project-1-v1-svg.zip'}),pack({bytes:new Uint8Array([1,2,3,4])})]){const h=harness([response]);await assert.rejects(downloadSavedExport(scope,h.options));assert.equal(h.saved.length,0);assert.equal(h.calls.length,1);}
});
test('a delayed old-scope response is ignored when the screen changes',async()=>{
 let live=true,resolve!:(r:Response)=>void;const h=harness([new Promise<Response>(r=>{resolve=r;})],()=>live);const pending=downloadSavedExport(scope,h.options);live=false;resolve(pack());assert.equal(await pending,false);assert.equal(h.saved.length,0);assert.equal(h.calls.length,1);
});
test('logout or another-tab actor change after receiving bytes prevents download',async()=>{
 for(const actor of [null,'actor-2']){const h=harness([pack(),session(actor)]);await assert.rejects(downloadSavedExport(scope,h.options),/로그인 사용자/);assert.equal(h.saved.length,0);assert.equal(h.calls.length,2);}
});
test('aborted or blocked downloads do not issue requests or deliver late session replies',async()=>{
 const abort=new AbortController();abort.abort();const h=harness([]);assert.equal(await downloadSavedExport(scope,{...h.options,signal:abort.signal}),false);assert.equal(h.calls.length,0);
 let resolve!:(r:Response)=>void;const late=harness([pack(),new Promise<Response>(r=>{resolve=r;})]);const controller=new AbortController();const pending=downloadSavedExport(scope,{...late.options,signal:controller.signal});await new Promise(r=>setImmediate(r));controller.abort();resolve(session(scope.actorId));assert.equal(await pending,false);assert.equal(late.saved.length,0);
});
