import type {CoraStore} from './store';
import {ClientAccounts,validateBindingVersion,type BindingVersion} from './client-accounts';
import {igOf} from './loop-service';
import {igConfig,seal,unseal,type InstagramConnections} from './instagram-connect';
import {IG_API_VERSION} from './publishing/instagram';
import {strategyModule} from './strategy';
import {validateSnapshot,type AccountSnapshot,type MeasuredPost} from './strategy-model';

type Options={periodStart:string;periodEnd:string;timezone:string;theme:string;limit:number;insights?:boolean};
/** Per-media insight metrics requested together; each maps onto an existing MeasuredPost field. */
export const INSIGHT_METRICS=['reach','saved','shares','views'] as const;
const INSIGHT_FIELD={reach:'reach',saved:'saves',shares:'shares',views:'views'} as const;
const INSIGHT_CONCURRENCY=5;
export const insightsGranted=(scopes:readonly string[])=>scopes.includes('instagram_business_manage_insights');
type InsightMetric=typeof INSIGHT_METRICS[number];
type Dependencies={ig:InstagramConnections;accounts:ClientAccounts;key:string;transport:typeof fetch;now:()=>number};
type Receipt={actor:string;client:string;version:number;binding:BindingVersion;igUserId:string;expires:number;snapshot:AccountSnapshot};
export type InstagramPreview={snapshot:AccountSnapshot;receipt:string;version:number;binding:BindingVersion};
export function instagramSnapshotModules(s:CoraStore):Dependencies {
 const ig=igOf(s);strategyModule(s);
 return {ig,accounts:s.module('client-accounts',db=>new ClientAccounts(db,s,ig)),key:igConfig().key,transport:fetch,now:Date.now};
}
function options(v:Record<string,unknown>,now:number):Options {
 const periodStart=String(v.periodStart??''),periodEnd=String(v.periodEnd??''),timezone=String(v.timezone??''),theme=String(v.theme??'').trim();
 const limit=Number(v.limit);
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new Error('수집 상한은1–50개 정수로 지정해 주세요.');
 validateSnapshot({platform:'instagram',handle:'validation',accountType:'creator',source:'owner_export',observedAt:new Date(now).toISOString(),periodStart,periodEnd,timezone,theme,followers:null,posts:[]});
 return {periodStart,periodEnd,timezone,theme,limit};
}
const count=(v:unknown):number|null=>Number.isSafeInteger(v)&&Number(v)>=0?Number(v):null;
/** One insights read. Never throws: provider errors, bad JSON and transport failures all become null (the raw text is dropped). */
async function readInsights(mediaId:string,metrics:readonly InsightMetric[],token:string,transport:typeof fetch,signal:AbortSignal):Promise<Partial<Record<InsightMetric,number|null>>|null> {
 const url=new URL('https://graph.instagram.com/'+IG_API_VERSION+'/'+mediaId+'/insights');url.searchParams.set('metric',metrics.join(','));
 try {
  const r=await transport(url.toString(),{headers:{Authorization:'Bearer '+token},signal,redirect:'error',cache:'no-store'});
  if(!r.ok)return null;
  const text=await r.text();if(text.length>200000)return null;
  const v=JSON.parse(text) as {data?:unknown};if(!v||typeof v!=='object'||!Array.isArray(v.data))return null;
  const out:Partial<Record<InsightMetric,number|null>>={};
  for(const raw of v.data){
   if(!raw||typeof raw!=='object')continue;const m=raw as {name?:unknown;values?:unknown;total_value?:{value?:unknown}};
   if(!metrics.includes(m.name as InsightMetric))continue;
   const value=m.total_value&&typeof m.total_value==='object'?m.total_value.value:Array.isArray(m.values)&&m.values.length===1&&m.values[0]&&typeof m.values[0]==='object'?(m.values[0] as {value?:unknown}).value:undefined;
   out[m.name as InsightMetric]=count(value);
  }
  return out;
 } catch { return null; }
}
/** Fills reach/saves/shares/views on each post in place. A combined request first; if it fails, each metric alone. */
async function collectMediaInsights(posts:MeasuredPost[],token:string,transport:typeof fetch,signal:AbortSignal) {
 let collected=0,incomplete=0,next=0;
 async function one(post:MeasuredPost) {
  let values=await readInsights(post.id,INSIGHT_METRICS,token,transport,signal);
  if(!values){values={};for(const metric of INSIGHT_METRICS){const single=await readInsights(post.id,[metric],token,transport,signal);values[metric]=single?.[metric]??null;}}
  for(const metric of INSIGHT_METRICS)post[INSIGHT_FIELD[metric]]=values[metric]??null;
  const got=INSIGHT_METRICS.filter(metric=>post[INSIGHT_FIELD[metric]]!==null).length;
  if(got)collected++;if(got<INSIGHT_METRICS.length)incomplete++;
 }
 async function worker(){while(next<posts.length)await one(posts[next++]);}
 await Promise.all(Array.from({length:Math.min(INSIGHT_CONCURRENCY,posts.length)},worker));
 return {collected,incomplete};
}
const identifier=(v:unknown)=>typeof v==='string'&&/^\d{1,40}$/.test(v);
/** Fixed official host, bearer header and local cursors only. Never follow paging.next or return raw provider errors. */
export async function collectInstagramSnapshot(id:string,token:string,o:Options,transport:typeof fetch=fetch,now=Date.now()):Promise<AccountSnapshot> {
 if(!identifier(id)||!token)throw new Error('유효한 연결 계정이 필요합니다.');
 const deadline=AbortSignal.timeout(60000);
 async function get(path:string,params:Record<string,string>) {
  const url=new URL('https://graph.instagram.com/'+IG_API_VERSION+'/'+path);for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
  let r:Response;try{r=await transport(url.toString(),{headers:{Authorization:'Bearer '+token},signal:deadline,redirect:'error',cache:'no-store'});}catch{throw new Error('Instagram 자료 요청이 중단되었습니다. 자동 재시도하지 않았습니다.');}
  if(!r.ok)throw new Error('Instagram 자료를 읽지 못했습니다. 연결 권한과 공급사 상태를 확인해 주세요.');
  const text=await r.text();if(text.length>2000000)throw new Error('Instagram 응답 크기 한도를 넘었습니다.');
  let v:Record<string,unknown>;try{v=JSON.parse(text);}catch{throw new Error('Instagram 응답 형식이 올바르지 않습니다.');}
  if(!v||typeof v!=='object'||Array.isArray(v)||v.error)throw new Error('Instagram 자료 응답을 확인해 주세요.');return v;
 }
 const profile=await get(id,{fields:'user_id,username,followers_count'});
 if(profile.user_id!==id||typeof profile.username!=='string'||!profile.username.trim()||profile.username.length>100)throw new Error('요청한 연결 계정과 응답 계정이 다릅니다.');
 const posts:MeasuredPost[]=[],seen=new Set<string>(),cursors=new Set<string>();let cursor='',pages=0,examined=0,partial=false,skipped=0;
 while(pages<5&&posts.length<o.limit) {
  const v=await get(id+'/media',{fields:'id,media_type,media_product_type,permalink,timestamp,like_count,comments_count',limit:'50',...(cursor?{after:cursor}:{})});pages++;
  if(!Array.isArray(v.data)||v.data.length>100)throw new Error('Instagram 게시물 목록 형식이 올바르지 않습니다.');
  for(const raw of v.data) {
   examined++;if(!raw||typeof raw!=='object'){skipped++;continue;}const p=raw as Record<string,unknown>;
   if(!identifier(p.id)||typeof p.timestamp!=='string'||!Number.isFinite(Date.parse(p.timestamp))){skipped++;continue;}
   if(seen.has(p.id as string)){skipped++;continue;}seen.add(p.id as string);
   const time=Date.parse(p.timestamp);if(time<Date.parse(o.periodStart)||time>Date.parse(o.periodEnd))continue;
   let url:URL;try{url=new URL(String(p.permalink));}catch{skipped++;continue;}
   if(url.protocol!=='https:'||!['www.instagram.com','instagram.com'].includes(url.hostname)||url.username||url.password||url.search||url.hash){skipped++;continue;}
   if(posts.length>=o.limit){partial=true;continue;}
   posts.push({id:p.id as string,url:url.toString(),publishedAt:new Date(time).toISOString(),format:p.media_type==='CAROUSEL_ALBUM'?'carousel':p.media_product_type==='REELS'?'reel':p.media_type==='VIDEO'?'video':p.media_type==='IMAGE'?'image':'unknown',likes:count(p.like_count),comments:count(p.comments_count),shares:null,saves:null,views:null,reach:null});
  }
  const paging=v.paging as {next?:unknown;cursors?:{after?:unknown}}|undefined;
  if(!paging?.next)break;
  const after=paging.cursors?.after;if(typeof after!=='string'||!after||after.length>1000||cursors.has(after)){partial=true;break;}
  if(pages>=5||posts.length>=o.limit){partial=true;break;}cursors.add(after);cursor=after;
 }
 let insight={collected:0,incomplete:0};
 if(o.insights)insight=await collectMediaInsights(posts,token,transport,deadline);
 const warnings=[o.insights?`게시물 ${posts.length}개 중 ${insight.collected}개의 인사이트(도달·저장·공유·조회)를 받았습니다.${insight.incomplete?` ${insight.incomplete}개 게시물은 일부 지표 없이 비워 두었습니다.`:''}`:'이 연결은 인사이트 권한(instagram_business_manage_insights)이 없어 저장·공유·조회·도달을 요청하지 않았습니다.','비즈니스/크리에이터 세부 유형을 조회하지 않아 프로페셔널로 표시합니다.','기간 밖 자료도 포함된 최신 게시물 목록을 최대5페이지까지만 탐색합니다. 전체 과거 게시물 수집을 보장하지 않습니다.'];
 if(partial)warnings.push('수집 상한 또는 페이지 정보 때문에 목록이 일부입니다.');
 if(skipped)warnings.push('중복 또는 형식이 맞지 않는 게시물 '+skipped+'개를 제외했습니다.');
 return validateSnapshot({platform:'instagram',handle:profile.username,accountType:'professional',source:'official_api',observedAt:new Date(now).toISOString(),...o,followers:count(profile.followers_count),posts,origin:{kind:'instagram_api',accountId:id,apiVersion:IG_API_VERSION,pages,examined,partial,warnings}});
}
function context(s:CoraStore,actor:string,client:string,version:unknown,binding:unknown,d:Dependencies) {
 return s.withClientAccess(actor,client,owner=>{
  if(owner!==actor)throw new Error('소유자만 연결 계정의 자료를 가져올 수 있습니다.');
  if(strategyModule(s).profile(owner,client).version!==version)throw new Error('CONFLICT');
  const expected=validateBindingVersion(binding),current=d.accounts.view(actor,client).binding;
  if(!current?.active||!expected||expected.accountId!==current.accountId||expected.version!==current.version)throw new Error('CONFLICT');
  return current;
 });
}
export async function previewInstagramSnapshot(s:CoraStore,actor:string,client:string,input:Record<string,unknown>,d=instagramSnapshotModules(s)):Promise<InstagramPreview> {
 strategyModule(s);if(!d.key)throw new Error('Instagram 서버 연결 설정을 먼저 준비해 주세요.');
 const o=options(input,d.now()),binding=context(s,actor,client,input.version,input.binding,d);
 // Refresh/token lookup is deliberately outside the scoped transaction.
 const token=await d.ig.token(actor,binding.igUserId);if(!token)throw new Error('Instagram 연결을 다시 승인해 주세요.');
 // Token refresh may have awaited while the selected binding or profile changed.
 // Stop before starting new profile/media reads; completed refresh work is retained.
 const ready=context(s,actor,client,input.version,input.binding,d);if(ready.igUserId!==binding.igUserId)throw new Error('CONFLICT');
 // Insights only for connections that recorded the insights scope; older rows with unknown scopes are not assumed to have it.
 const granted=d.ig.accounts(actor).find(a=>a.igUserId===binding.igUserId)?.scopes??[];
 const snapshot=await collectInstagramSnapshot(binding.igUserId,token,{...o,insights:insightsGranted(granted)},d.transport,d.now());
 const current=context(s,actor,client,input.version,input.binding,d);if(current.igUserId!==binding.igUserId)throw new Error('CONFLICT');
 const value:Receipt={actor,client,version:input.version as number,binding:{accountId:binding.accountId,version:binding.version},igUserId:binding.igUserId,expires:d.now()+600000,snapshot};
 return {snapshot,version:value.version,binding:value.binding,receipt:seal(JSON.stringify(value),d.key)};
}
export function acceptInstagramSnapshot(s:CoraStore,actor:string,client:string,input:Record<string,unknown>,d=instagramSnapshotModules(s)) {
 const m=strategyModule(s);let r:Receipt;
 try{if(typeof input.receipt!=='string'||input.receipt.length>500000)throw new Error();const parts=input.receipt.split('.');if(parts.length!==4||parts[0]!=='v1'||parts.slice(1).some(p=>!p||Buffer.from(p,'base64').toString('base64')!==p))throw new Error();r=JSON.parse(unseal(input.receipt,d.key));}catch{throw new Error('자료 미리보기 확인 정보가 올바르지 않습니다.');}
 if(r.actor!==actor||r.client!==client||r.expires<=d.now()||r.version!==input.version)throw new Error('미리보기의 사용자·고객사·버전 또는 유효기간이 바뀌었습니다. 다시 가져와 주세요.');
 context(s,actor,client,r.version,r.binding,d);
 return s.withClientAccess(actor,client,owner=>{
  if(owner!==actor)throw new Error('NOT_FOUND');
  const current=d.accounts.view(actor,client).binding;if(current?.igUserId!==r.igUserId||current.accountId!==r.binding.accountId||current.version!==r.binding.version||!current.active)throw new Error('CONFLICT');
  const snapshot=validateSnapshot(r.snapshot),profile=m.profile(owner,client);
  if(profile.version!==r.version)throw new Error('CONFLICT');
  // New target first; retain previous observations/comparison candidates and all answers/materials.
  if(profile.draft.snapshots.length>=20)throw new Error('계정 자료가20개입니다. 기존 자료를 먼저 정리해 주세요.');
  return {profile:m.save(owner,client,r.version,{...profile.draft,snapshots:[snapshot,...profile.draft.snapshots]})};
 });
}
