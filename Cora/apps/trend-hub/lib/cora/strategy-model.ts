/** Browser-safe contracts. Imported measurements are not an OAuth connection or a causal diagnosis. */
export const platforms=['instagram','youtube','tiktok'] as const;
export type Platform=typeof platforms[number];
export const questions=[
 {key:'audience',title:'누구의 어떤 문제를 해결하고 싶나요?',hint:'구체적인 독자와 그 사람이 겪는 상황을 적어 주세요.'},
 {key:'promise',title:'이 계정을 계속 볼 이유는 무엇인가요?',hint:'독자가 반복해서 얻을 정보·경험과 다른 계정과의 차이를 적어 주세요.'},
 {key:'goal',title:'콘텐츠를 통해 무엇을 달성하고 싶나요?',hint:'인지도·커뮤니티·문의·판매 중 우선순위와 기간을 직접 정해 주세요.'},
 {key:'kpi',title:'무엇을 보고 다음 콘텐츠를 바꿀까요?',hint:'예: 저장, 댓글의 질문, 프로필 방문, 링크 클릭. 수집 불가한 지표는 별도로 기록합니다.'},
 {key:'capacity',title:'실제로 만들 수 있는 콘텐츠는 어떤 것인가요?',hint:'촬영 가능 여부, 사용 가능한 자료, 형식, 원하는 제작량을 적어 주세요.'},
 {key:'boundaries',title:'지켜야 할 사실과 피해야 할 표현은 무엇인가요?',hint:'제품·서비스의 확인된 사실, 금지 표현, 브랜드의 말투를 적어 주세요.'},
] as const;
export type Answers=Record<typeof questions[number]['key'],string>;
export const blankAnswers:Answers={audience:'',promise:'',goal:'',kpi:'',capacity:'',boundaries:''};
export type SourceOrigin={kind:'url'|'text_file'|'pdf';name:string;importedAt:string;truncated:boolean};
export interface Knowledge {id:string;title:string;text:string;url:string;enabled:boolean;origin?:SourceOrigin}
export interface MeasuredPost {id:string;url:string;publishedAt:string;format:string;likes:number|null;comments:number|null;shares:number|null;saves:number|null;views:number|null;reach:number|null}
export interface AccountSnapshot {platform:Platform;handle:string;accountType:'business'|'creator'|'personal';source:'owner_export'|'public_observation';observedAt:string;periodStart:string;periodEnd:string;timezone:string;theme:string;followers:number|null;posts:MeasuredPost[]}
export interface StrategyDraft {answers:Answers;knowledge:Knowledge[];snapshots:AccountSnapshot[]}
export interface StrategyProfile {version:number;draft:StrategyDraft;updatedAt:string}
export interface StrategyBrief {id:string;version:number;profileVersion:number;brandVersion:number;createdAt:string;answers:Answers;knowledge:Knowledge[];snapshot:AccountSnapshot|null;proposal:Proposal|null}
export interface Proposal {summary:string;series:{title:string;format:string;reason:string;sourceIds:string[];observe:string}[];questions:string[]}
export const emptyStrategy=():StrategyDraft=>({answers:{...blankAnswers},knowledge:[],snapshots:[]});
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function text(v:unknown,max:number,required=false){if(typeof v!=='string'||v.length>max||(required&&!v.trim()))throw new Error('입력 길이와 필수 내용을 확인해 주세요.');return v.trim();}
function metric(v:unknown){if(v===null)return null;if(!Number.isSafeInteger(v)||Number(v)<0)throw new Error('지표는 음수가 아닌 정수 또는 null이어야 합니다. 누락된 값을 0으로 바꾸지 마세요.');return Number(v);}
function date(v:unknown){const value=text(v,40,true);if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))throw new Error('날짜는 시간대가 포함된 ISO 형식이어야 합니다.');return value;}
export function webUrl(v:unknown,required=false){const value=text(v,1000,required);if(!value)return '';let u:URL;try{u=new URL(value);}catch{throw new Error('자료 URL을 확인해 주세요.');}if(u.protocol!=='https:'||u.username||u.password)throw new Error('자료 URL은 계정 정보 없는 HTTPS 주소여야 합니다.');return value;}
export function validateSnapshot(v:unknown):AccountSnapshot{
 if(!object(v)||!platforms.includes(v.platform as Platform)||!['business','creator','personal'].includes(String(v.accountType))||!['owner_export','public_observation'].includes(String(v.source)))throw new Error('플랫폼·계정 유형·자료 출처를 확인해 주세요.');
 const observedAt=date(v.observedAt),periodStart=date(v.periodStart),periodEnd=date(v.periodEnd);if(Date.parse(periodStart)>Date.parse(periodEnd)||Date.parse(periodEnd)>Date.parse(observedAt)||Date.parse(observedAt)>Date.now()+300000)throw new Error('관측 시각과 분석 기간의 순서를 확인해 주세요.');
 const timezone=text(v.timezone,80,true);try{new Intl.DateTimeFormat('en',{timeZone:timezone});}catch{throw new Error('유효한 시간대를 입력해 주세요.');}
 if(!Array.isArray(v.posts)||v.posts.length>500)throw new Error('게시물은 한 번에 500개 이내입니다.');
 const posts=v.posts.map((p):MeasuredPost=>{if(!object(p))throw new Error('게시물 형식을 확인해 주세요.');const publishedAt=date(p.publishedAt);if(Date.parse(publishedAt)<Date.parse(periodStart)||Date.parse(publishedAt)>Date.parse(periodEnd))throw new Error('분석 기간 밖의 게시물입니다.');
  const privateMetrics=v.source==='public_observation';if(privateMetrics&&(p.saves!==null||p.reach!==null))throw new Error('공개 관찰에 저장·도달 같은 비공개 지표를 넣을 수 없습니다.');
  return {id:text(p.id,100,true),url:webUrl(p.url,true),publishedAt,format:text(p.format,80,true),likes:metric(p.likes),comments:metric(p.comments),shares:metric(p.shares),saves:metric(p.saves),views:metric(p.views),reach:metric(p.reach)};});
 if(new Set(posts.map(p=>p.id)).size!==posts.length||new Set(posts.map(p=>p.url)).size!==posts.length)throw new Error('동일 게시물이 중복되어 있습니다.');
 return {platform:v.platform as Platform,handle:text(v.handle,100,true),accountType:v.accountType as AccountSnapshot['accountType'],source:v.source as AccountSnapshot['source'],observedAt,periodStart,periodEnd,timezone,theme:text(v.theme,100,true),followers:metric(v.followers),posts};
}
export function validateSourceOrigin(v:unknown):SourceOrigin{if(!object(v)||!['url','text_file','pdf'].includes(String(v.kind))||typeof v.truncated!=='boolean')throw new Error('자료 가져오기 정보를 확인해 주세요.');return {kind:v.kind as SourceOrigin['kind'],name:text(v.name,160),importedAt:date(v.importedAt),truncated:v.truncated};}
export function validateStrategy(v:unknown):StrategyDraft {
 if(!object(v)||!object(v.answers)||!Array.isArray(v.knowledge)||!Array.isArray(v.snapshots)||v.knowledge.length>20||v.snapshots.length>20)throw new Error('설정 형식과 자료 한도를 확인해 주세요.');
 const answers={...blankAnswers};for(const q of questions)answers[q.key]=text(v.answers[q.key],2000);
 const knowledge=v.knowledge.map((k):Knowledge=>{if(!object(k)||typeof k.enabled!=='boolean')throw new Error('자료 선택을 확인해 주세요.');return {id:text(k.id,80,true),title:text(k.title,160,true),text:text(k.text,6000,true),url:webUrl(k.url),enabled:k.enabled,...(k.origin?{origin:validateSourceOrigin(k.origin)}:{})};});
 if(new Set(knowledge.map(k=>k.id)).size!==knowledge.length||knowledge.filter(k=>k.enabled).length>5||knowledge.filter(k=>k.enabled).reduce((n,k)=>n+k.text.length+k.title.length,0)>12000)throw new Error('제작에 쓸 자료는 중복 없이 5개·12000자 이내로 선택해 주세요.');
 const snapshots=v.snapshots.map(validateSnapshot);if(new Set(snapshots.map(s=>s.platform+':'+s.handle.toLowerCase()+':'+s.observedAt)).size!==snapshots.length)throw new Error('같은 계정·관측 시각 자료가 중복되었습니다.');return {answers,knowledge,snapshots};
}
/** Comparable public formula only; missing numerators never become zeros. */
export function diagnose(s:AccountSnapshot){
 const measured=s.posts.filter(p=>p.likes!==null&&p.comments!==null),denominator=s.followers;
 const er=denominator&&measured.length?100*measured.reduce((n,p)=>n+p.likes!+p.comments!,0)/measured.length/denominator:null;
 const views=s.posts.filter(p=>p.views!==null);const averageViews=views.length?views.reduce((n,p)=>n+p.views!,0)/views.length:null;
 return {postCount:s.posts.length,measuredCount:measured.length,followers:s.followers,engagementRate:er,averageViews,viewCount:views.length,formula:'게시물별 (좋아요 + 댓글) / 관측 시점 팔로워 × 100의 평균',warnings:[...(!denominator?['팔로워 값이 없거나 0이므로 참여율을 계산할 수 없습니다.']:[]),...(measured.length<s.posts.length?['좋아요·댓글이 누락된 게시물은 참여율에서 제외했습니다.']:[]),'관측 시점의 누적 반응입니다. 게시 경과일과 수집 범위 차이가 결과에 영향을 줍니다.','팔로워 증가·성장 원인·전체 모집단 내 순위는 이 자료만으로 판정하지 않습니다.']};
}
export function comparePeers(s:AccountSnapshot,peers:AccountSnapshot[]){
 const ratio=(p:AccountSnapshot)=>s.followers&&p.followers?p.followers/s.followers:null;
 const unique=[...new Map(peers.map(p=>[p.platform+':'+p.handle.toLowerCase(),p])).values()];
 const eligible=unique.filter(p=>p.handle!==s.handle&&p.platform===s.platform&&p.theme===s.theme&&Date.parse(p.periodStart)===Date.parse(s.periodStart)&&Date.parse(p.periodEnd)===Date.parse(s.periodEnd)&&p.timezone===s.timezone&&ratio(p)!>=.5&&ratio(p)!<=2&&diagnose(p).measuredCount>=3&&diagnose(p).engagementRate!==null);
 const own=diagnose(s),values=eligible.map(p=>diagnose(p).engagementRate!).sort((a,b)=>a-b);
 const median=values.length?(values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2:null;
 return {eligible,median,percentile:values.length>=5&&own.measuredCount>=3&&own.engagementRate!==null?100*values.filter(v=>v<=own.engagementRate!).length/values.length:null,method:'동일 플랫폼·주제·기간·시간대, 팔로워 0.5–2배, 유효 게시물 3개 이상. 백분위는 다른 계정 5개 이상일 때만 표시하며 가져온 표본에 한정합니다.'};
}
export function validateProposal(v:unknown,knowledge:Knowledge[]):Proposal {
 if(!object(v)||!Array.isArray(v.series)||v.series.length<1||v.series.length>5||!Array.isArray(v.questions)||v.questions.length>5)throw new Error('AI 제안 형식을 확인해 주세요.');
 const series=v.series.map(p=>{if(!object(p)||!Array.isArray(p.sourceIds)||!p.sourceIds.length||p.sourceIds.some(id=>!knowledge.some(k=>k.enabled&&k.id===id)))throw new Error('AI가 존재하지 않는 자료를 근거로 제시했습니다.');return {title:text(p.title,160,true),format:text(p.format,80,true),reason:text(p.reason,1000,true),sourceIds:p.sourceIds as string[],observe:text(p.observe,500,true)};});
 return {summary:text(v.summary,2000,true),series,questions:v.questions.map(q=>text(q,500,true))};
}
