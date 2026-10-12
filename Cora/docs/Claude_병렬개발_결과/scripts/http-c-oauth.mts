// Isolated HTTP check for area C with OAuth settings cleared. Requires synthetic CORA_DATA_DIR, offline gateway, server on 127.0.0.1:3214/3215.
import assert from 'node:assert/strict';import path from 'node:path';
const base=process.env.CHECK_BASE??'http://127.0.0.1:3214';
if(!/\.claude-runtime\/synthetic-data$/.test(process.env.CORA_DATA_DIR??''))throw new Error('synthetic CORA_DATA_DIR required');
for(const k of ['CORA_IG_APP_ID','CORA_IG_APP_SECRET','CORA_IG_REDIRECT_URI','CORA_SECRET_KEY','CORA_ORIGIN'])if(process.env[k])throw new Error(k+' must be cleared');
const results:{name:string;status:number;ok:boolean}[]=[];
async function call(name:string,url:string,init:RequestInit&{headers?:Record<string,string>}={},expect:number){const r=await fetch(base+url,{redirect:'manual',...init,headers:{origin:base,'content-type':'application/json',...(init.headers??{})}});const text=await r.text();results.push({name,status:r.status,ok:r.status===expect});assert.equal(r.status,expect,name+' '+text.slice(0,200));return {r,text};}
// Reuse the synthetic account created by the first run (no duplicate accounts); create one only if none exists.
const {DatabaseSync:Db}=await import('node:sqlite');const ro=new Db(path.join(process.env.CORA_DATA_DIR!,'studio.sqlite'),{readOnly:true});
const existing=(ro.prepare("SELECT email FROM users WHERE email LIKE 'oauth-%@synthetic.test' ORDER BY email DESC LIMIT 1").get() as {email:string}|undefined)?.email;ro.close();
const stamp=existing?existing.slice('oauth-'.length,existing.indexOf('@')):String(Date.now());
const {r:sr,text:st}=await call(existing?'login existing synthetic account':'signup','/api/cora/session',{method:'POST',body:JSON.stringify({mode:existing?'login':'signup',email:`oauth-${stamp}@synthetic.test`,password:'synthetic-password-'+stamp})},200);
const cookie=sr.headers.get('set-cookie')!.split(';')[0],uid=JSON.parse(st).user.id;
await call('start without session 401','/api/cora/connect/instagram?json=1',{},401);
const {text:setup}=await call('setup readiness 200','/api/cora/connect/instagram?setup=1',{headers:{cookie}},200);
assert.equal(JSON.parse(setup).localConfigReady,false);assert.ok(JSON.parse(setup).checks.every((c:{ready:boolean})=>c.ready===false));
const {text:start}=await call('start unconfigured 503','/api/cora/connect/instagram?json=1',{headers:{cookie}},503);
assert.match(JSON.parse(start).error,/CORA_IG_APP_ID/);
const {r:cb}=await call('callback without session redirects','/api/cora/connect/instagram/callback?code=synthetic&state=synthetic',{},307);
assert.match(cb.headers.get('location')??'',/instagram=login/);assert.equal(cb.headers.get('cache-control'),'no-store');
const {r:cb2}=await call('callback unknown state redirects expired','/api/cora/connect/instagram/callback?code=synthetic&state=unknown-state',{headers:{cookie}},307);
assert.match(cb2.headers.get('location')??'',/instagram=expired/);
await call('disconnect cross-origin 403','/api/cora/connect/instagram',{method:'POST',headers:{origin:'https://evil.example',cookie},body:JSON.stringify({action:'disconnect'})},403);
const {text:disc}=await call('disconnect own (none) 200','/api/cora/connect/instagram',{method:'POST',headers:{cookie},body:JSON.stringify({action:'disconnect'})},200);
assert.equal(JSON.parse(disc).disconnected,false);
// No OAuth state was created while unconfigured.
const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(path.join(process.env.CORA_DATA_DIR!,'studio.sqlite'),{readOnly:true});
const has=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ig_oauth_states'").get();const states=has?(db.prepare('SELECT COUNT(*) n FROM ig_oauth_states WHERE user_id=?').get(uid) as {n:number}).n:0;db.close();
assert.equal(states,0);
// Setting names (e.g. CORA_IG_APP_SECRET) may appear; values are cleared, and no token-shaped content may appear.
const all=[setup,start].join('\n');assert.doesNotMatch(all,/token=|access_token|Bearer /i);
console.log(JSON.stringify({base,account:existing?'reused':'created',checks:results,oauthStatesCreated:states,providerCalls:'none (unconfigured; no outbound requests possible)'},null,1));
