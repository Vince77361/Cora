import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createLanProxy,privateIPv4} from '../share-local.mjs';

async function listen(server) {server.listen(0,'127.0.0.1'); await once(server,'listening');return server.address().port;}
async function fixture(t) {
  const seen=[];
  const target=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req) body+=chunk;
    seen.push({url:req.url,headers:req.headers,body});
    if(req.url==='/redirect'){res.writeHead(302,{location:`http://127.0.0.1:${target.address().port}/workspace`});res.end();return;}
    res.setHeader('set-cookie','cora_session=synthetic; HttpOnly; SameSite=Lax; Path=/api/cora');
    res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,body}));
  });
  const targetPort=await listen(target),probe=http.createServer(),listenPort=await listen(probe);
  await new Promise(resolve=>probe.close(resolve));
  const proxy=createLanProxy({host:'127.0.0.1',listenPort,targetPort});
  proxy.listen(listenPort,'127.0.0.1');await once(proxy,'listening');
  t.after(()=>Promise.all([new Promise(r=>{proxy.closeAllConnections();proxy.close(r);}),new Promise(r=>{target.closeAllConnections();target.close(r);})]));
  return {proxy,target,seen,origin:`http://127.0.0.1:${listenPort}`,upstream:`http://127.0.0.1:${targetPort}`};
}
test('private address guard excludes public, wildcard, DNS and IPv6',()=>{
  for(const ip of ['192.168.219.108','10.1.2.3','172.16.0.1','172.31.255.254']) assert.equal(privateIPv4(ip),true);
  for(const ip of ['0.0.0.0','8.8.8.8','172.32.0.1','localhost','::1',undefined]) assert.equal(privateIPv4(ip),false);
  assert.throws(()=>createLanProxy({host:'0.0.0.0'}));
  assert.throws(()=>createLanProxy({host:'127.0.0.1',listenPort:'3211junk'}));
});
test('same-origin requests preserve body/cookie and translate validated headers',async t=>{
  const f=await fixture(t);
  const response=await fetch(f.origin+'/api/cora/session',{method:'POST',headers:{origin:f.origin,referer:f.origin+'/workspace','content-type':'application/json',cookie:'cora_session=synthetic','x-forwarded-for':'spoof','x-forwarded-host':'attacker.example'},body:JSON.stringify({mode:'login',value:'synthetic'})});
  assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/HttpOnly/);
  assert.equal((await response.json()).body,JSON.stringify({mode:'login',value:'synthetic'}));
  assert.equal(f.seen[0].headers.origin,f.upstream);assert.equal(f.seen[0].headers.host,new URL(f.upstream).host);
  assert.equal(f.seen[0].headers.referer,f.upstream+'/workspace');assert.equal(f.seen[0].headers.cookie,'cora_session=synthetic');
  assert.equal(f.seen[0].headers['x-forwarded-for'],'127.0.0.1');assert.equal(f.seen[0].headers['x-forwarded-host'],undefined);
  const redirect=await fetch(f.origin+'/redirect',{redirect:'manual'});assert.equal(redirect.headers.get('location'),f.origin+'/workspace');
});
test('foreign/missing origins and forged hosts never reach the server',async t=>{
  const f=await fixture(t);
  for(const headers of [{},{origin:'https://attacker.example'},{origin:'null'},{origin:f.upstream}]) {
    const res=await fetch(f.origin+'/api/cora/session',{method:'POST',headers,body:'{}'});assert.equal(res.status,403);
  }
  const forged=await new Promise((resolve,reject)=>{const request=http.request(f.origin+'/api/cora/session',{method:'POST',headers:{origin:f.origin,host:'attacker.example'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);request.end('{}');});
  assert.equal(forged,403);
  assert.equal((await fetch(f.origin+'/api/cora/session',{headers:{origin:'https://attacker.example'}})).status,403);
  assert.equal((await fetch(f.origin+'/workspace',{headers:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal(f.seen.length,0);
  assert.equal((await fetch(f.origin+'/workspace')).status,200);assert.equal(f.seen.length,1);
  const navigation=await new Promise((resolve,reject)=>{const request=http.request(f.origin+'/workspace',{headers:{'sec-fetch-site':'cross-site','sec-fetch-mode':'navigate','sec-fetch-dest':'document'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);request.end();});
  assert.equal(navigation,200);assert.equal(f.seen.length,2);
});
test('upstream failure returns a generic message without server internals',async t=>{
  const f=await fixture(t);await new Promise(resolve=>{f.target.closeAllConnections();f.target.close(resolve);});
  const response=await fetch(f.origin+'/workspace');assert.equal(response.status,502);
  const text=await response.text();assert.match(text,/Cora/);assert.doesNotMatch(text,/ECONNREFUSED|stack|127\.0\.0\.1/);
});
