// Wi-Fi-only entry for the existing loopback Cora server. Never loads credentials or a DB.
import http from 'node:http';
import {networkInterfaces} from 'node:os';
import {isIPv4} from 'node:net';
import {pathToFileURL} from 'node:url';

export function privateIPv4(host) {
  if (!isIPv4(host)) return false;
  const [a,b] = host.split('.').map(Number);
  return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31;
}
function port(value) {
  if (!/^\d+$/.test(String(value)) || +value < 1 || +value > 65535) throw new Error('잘못된 포트입니다.');
  return +value;
}
const hop = ['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade'];
function cleanHeaders(headers) {
  const out = {...headers};
  for (const name of [...hop,...String(headers.connection || '').split(',').map(s=>s.trim().toLowerCase())]) delete out[name];
  for (const name of Object.keys(out)) if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete out[name];
  return out;
}
export function createLanProxy({host,listenPort=3211,targetPort=3210}) {
  // Loopback is allowed for isolated contract tests; CLI requires an assigned private LAN address.
  if (!privateIPv4(host) && host !== '127.0.0.1') throw new Error('사설 IPv4 주소만 사용할 수 있습니다.');
  listenPort=port(listenPort); targetPort=port(targetPort);
  const origin=`http://${host}:${listenPort}`, upstream=`http://127.0.0.1:${targetPort}`;
  const server=http.createServer({maxHeaderSize:16384},(req,res)=>{
    const fail=(status,message)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify({error:message}));};
    // Validate the browser-facing origin before translating it for the loopback service.
    if (req.headers.host !== `${host}:${listenPort}` || !req.url?.startsWith('/') || req.url.startsWith('//')) return fail(403,'접속 주소를 확인해 주세요.');
    const supplied=req.headers.origin;
    if (supplied !== undefined && supplied !== origin || !['GET','HEAD','OPTIONS'].includes(req.method) && supplied !== origin) return fail(403,'같은 사이트에서 요청해 주세요.');
    const navigation=['GET','HEAD'].includes(req.method) && req.headers['sec-fetch-mode']==='navigate' && req.headers['sec-fetch-dest']==='document';
    if (req.headers['sec-fetch-site'] === 'cross-site' && supplied !== origin && !navigation) return fail(403,'같은 사이트에서 요청해 주세요.');
    const headers=cleanHeaders(req.headers);
    headers.host=`127.0.0.1:${targetPort}`;
    headers['x-forwarded-for']=req.socket.remoteAddress || host;
    if (supplied) headers.origin=upstream;
    if (headers.referer) {
      try {const ref=new URL(headers.referer); if (ref.origin===origin) headers.referer=upstream+ref.pathname+ref.search; else delete headers.referer;}
      catch {delete headers.referer;}
    }
    const proxy=http.request({hostname:'127.0.0.1',port:targetPort,method:req.method,path:req.url,headers},response=>{
      const responseHeaders=cleanHeaders(response.headers);
      if (typeof responseHeaders.location==='string' && (responseHeaders.location===upstream || responseHeaders.location.startsWith(upstream+'/'))) responseHeaders.location=origin+responseHeaders.location.slice(upstream.length);
      res.writeHead(response.statusCode || 502,responseHeaders);
      response.on('error',()=>res.destroy());
      response.pipe(res);
    });
    proxy.on('error',()=>{if (!res.headersSent) fail(502,'이 컴퓨터의 Cora 실행 상태를 확인해 주세요.'); else res.destroy();});
    req.on('aborted',()=>proxy.destroy());
    req.on('error',()=>proxy.destroy());
    res.on('close',()=>{if (!res.writableEnded) proxy.destroy();});
    req.pipe(proxy);
  });
  server.on('upgrade',(_req,socket)=>socket.destroy());
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host=process.env.CORA_LAN_HOST;
  const addresses=Object.values(networkInterfaces()).flat().filter(Boolean);
  if (!privateIPv4(host) || !addresses.some(a=>a.address===host && !a.internal)) throw new Error('CORA_LAN_HOST에 이 컴퓨터의 Wi-Fi 사설 IPv4 주소를 지정하세요.');
  const listenPort=port(process.env.CORA_LAN_PORT || 3211),targetPort=port(process.env.CORA_PORT || 3210);
  const server=createLanProxy({host,listenPort,targetPort});
  server.on('error',()=>{console.error('Wi-Fi 접속을 시작하지 못했습니다. 주소와 포트 사용 상태를 확인하세요.');process.exitCode=1;});
  server.listen(listenPort,host,()=>console.log(`Cora Wi-Fi 접속: http://${host}:${listenPort}/workspace\n기존 Cora 로그인과 자료를 사용합니다. 원본 서버: 127.0.0.1:${targetPort}`));
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(()=>process.exit(0)));
}
