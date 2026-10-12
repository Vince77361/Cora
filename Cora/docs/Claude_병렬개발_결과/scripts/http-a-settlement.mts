// Isolated HTTP check for area A. Requires: synthetic CORA_DATA_DIR, CORA_GATEWAY=offline, server on 127.0.0.1:3214 or 3215.
import path from 'node:path';import assert from 'node:assert/strict';
const base=process.env.CHECK_BASE??'http://127.0.0.1:3214',app=process.env.APP_DIR!;
if(!/\.claude-runtime\/synthetic-data$/.test(process.env.CORA_DATA_DIR??''))throw new Error('synthetic CORA_DATA_DIR required');
if(process.env.CORA_GATEWAY!=='offline')throw new Error('offline gateway required');
const {CoraStore}=await import(path.join(app,'lib/cora/store.ts'));const {usageSettlement,usageFromProviderResponse}=await import(path.join(app,'lib/cora/usage-settlement.ts'));
const results:{name:string;status:number;ok:boolean}[]=[];
async function call(name:string,url:string,init:RequestInit={},expect:number){const r=await fetch(base+url,{...init,headers:{origin:base,'content-type':'application/json',...(init.headers??{})}});const body=await r.json().catch(()=>null);results.push({name,status:r.status,ok:r.status===expect});assert.equal(r.status,expect,name);return {r,body};}
const stamp=Date.now(),pw='synthetic-password-'+stamp;
async function account(tag:string){const {r,body}=await call('signup '+tag,'/api/cora/session',{method:'POST',body:JSON.stringify({mode:'signup',email:`${tag}-${stamp}@synthetic.test`,password:pw})},200);return {id:body.user.id as string,cookie:r.headers.get('set-cookie')!.split(';')[0]};}
const A=await account('settle-a'),B=await account('settle-b');
const s=new CoraStore(path.join(process.env.CORA_DATA_DIR!,'studio.sqlite'));const m=usageSettlement(s);const now=Date.now();
const r1=s.addScopedItem(A.id,null,'run','합성 호출 1',{prompt:'private-prompt-'+stamp},now),r2=s.addScopedItem(A.id,null,'run','합성 호출 2',{},now);
m.recordUsage(A.id,r1.id,usageFromProviderResponse({usage:{prompt_tokens:1000,completion_tokens:500,prompt_cache_hit_tokens:200,prompt_cache_miss_tokens:800}},'deepseek','deepseek-flash'),now);
m.recordEstimate(A.id,r1.id,{version:'synthetic-fixture',source:'synthetic fixture, not a real price',provider:'deepseek',model:'deepseek-flash',currency:'USD',effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,perMillion:{input:'0.5',cacheHitInput:'0.1',cacheMissInput:'0.5',output:'2'}},now);
m.recordProviderCost(A.id,r2.id,{currency:'USD',amount:'0.002',source:'provider_response'},now);m.recordProviderCost(A.id,r2.id,{currency:'USD',amount:'0.009',source:'provider_response'},now);
s.close();
await call('no session 401','/api/cora/budget?records=1',{},401);
await call('actor mismatch 409',`/api/cora/budget?records=1&actorId=${B.id}`,{headers:{cookie:A.cookie}},409);
await call('bad period 400','/api/cora/budget?records=1&period=2026-13',{headers:{cookie:A.cookie}},400);
const {body:a}=await call('own month 200',`/api/cora/budget?records=1&actorId=${A.id}`,{headers:{cookie:A.cookie}},200);
assert.equal(a.settlement.calls,2);assert.equal(a.settlement.usage.providerReported,1);assert.deepEqual(a.settlement.estimated.byCurrency,[{currency:'USD',amount:'0.00142'}]);
assert.deepEqual(a.settlement.providerReported.byCurrency,[{currency:'USD',amount:'0.002'}]);assert.deepEqual(a.settlement.conflicts,{records:1,calls:1});
assert.equal(a.settlement.settlementVerified,false);assert.equal(a.settlement.actualCostWon,null);assert.equal(a.settlement.providerChargeCapVerified,false);assert.equal(a.budget.settlementVerified,false);
assert.ok(!JSON.stringify(a).includes('private-prompt'));
const {body:b}=await call('other account 200',`/api/cora/budget?records=1&actorId=${B.id}`,{headers:{cookie:B.cookie}},200);assert.equal(b.settlement.calls,0);assert.equal(b.history.records.length,0);
const {body:noRec}=await call('budget without records 200','/api/cora/budget',{headers:{cookie:A.cookie}},200);assert.ok(!('settlement' in noRec));
console.log(JSON.stringify({base,checks:results,settlementA:a.settlement},null,1));
