// 계정 진단 1·3단계(이번 주 과제 1 · 계정 진단과 콘텐츠 추천):
// ① 도달 대비 저장률·공유율·저장+공유율 ③ '평소 대비 몇 배'로 잘 된 게시물(Sandcastles식 이상치: 같은 계정·같은 형식의 가까운 게시물 중앙값과 비교).
// 계정 자료만 쓰는 기술통계다. 성과 원인·추천 성과를 판정하지 않는다.
import type {AccountSnapshot,MeasuredPost} from './strategy-model';

export interface ReachRate {value:number|null;measuredCount:number;totalCount:number;formula:string}
/** 비교 게시물이 이보다 적으면 배수를 계산하지 않는다. */
export const MIN_BASELINE_POSTS=5;
/** 비교에 쓰는 가까운 게시물 수 상한. */
export const BASELINE_WINDOW=20;
/** 올린 지 이 시간이 안 된 게시물은 반응이 덜 쌓여 뺀다. */
export const FRESH_HOURS=48;
export const STANDOUT_BIG=3,STANDOUT_UP=1.2,STANDOUT_DOWN=.8;
export type StandoutBand='big'|'up'|'normal'|'down';
export const BAND_LABELS:Record<StandoutBand,string>={big:'크게 잘 됨',up:'평소보다 잘 됨',normal:'평소 수준',down:'평소보다 낮음'};

const median=(v:number[])=>{const s=[...v].sort((a,b)=>a-b),n=s.length;return n?(s[(n-1)>>1]+s[n>>1])/2:null;};
const r2=(n:number)=>Math.round(n*100)/100;

function reachRate(posts:MeasuredPost[],pick:(p:MeasuredPost)=>number|null,label:string):ReachRate{
 const ok=posts.filter(p=>p.reach!==null&&p.reach>0&&pick(p)!==null);
 const reach=ok.reduce((n,p)=>n+p.reach!,0);
 return {value:ok.length?r2(100*ok.reduce((n,p)=>n+pick(p)!,0)/reach):null,measuredCount:ok.length,totalCount:posts.length,formula:`${label} 합 ÷ 도달 합 × 100 (${label}·도달이 모두 있고 도달이 0보다 큰 게시물)`};
}
/** ① 도달 대비 저장률·공유율·저장+공유율. 남의 계정 공개 관찰에는 저장·도달이 없어 계산하지 않는다. */
export function reachRates(s:AccountSnapshot){
 const restricted=s.source==='public_observation';
 return {restricted,save:reachRate(s.posts,p=>p.saves,'저장'),share:reachRate(s.posts,p=>p.shares,'공유'),
  saveShare:reachRate(s.posts,p=>p.saves===null||p.shares===null?null:p.saves+p.shares,'저장+공유')};
}

export interface StandoutPost {id:string;url:string;format:string;publishedAt:string;value:number;baseline:number;multiple:number;band:StandoutBand;comparedWith:number}
export interface Standouts {metric:'views'|'engagement';metricLabel:string;
 /** 내 계정의 평소 수준: 최근 게시물 최대 20개의 중앙값. */ usual:number|null;
 posts:StandoutPost[];top:StandoutPost[];excludedFresh:number;excludedFewPeers:number;method:string}

/**
 * ③ 배수 = 이 게시물 값 ÷ 같은 계정·같은 형식에서 날짜가 가까운 다른 게시물 최대 20개의 중앙값.
 * 3배 이상 크게 잘 됨, 1.2배 이상 평소보다 잘 됨, 0.8배 이하 평소보다 낮음. 48시간 안 된 게시물 제외, 비교 게시물 5개 미만이면 계산 안 함.
 * 조회수가 있는 게시물이 5개 미만이면 좋아요+댓글로 계산한다.
 */
export function standoutPosts(s:AccountSnapshot):Standouts{
 const observed=Date.parse(s.observedAt),fresh=(p:MeasuredPost)=>observed-Date.parse(p.publishedAt)<FRESH_HOURS*3600_000;
 const settled=s.posts.filter(p=>!fresh(p)),excludedFresh=s.posts.length-settled.length;
 const withViews=settled.filter(p=>p.views!==null);
 const metric=withViews.length>=MIN_BASELINE_POSTS?'views' as const:'engagement' as const;
 const value=(p:MeasuredPost)=>metric==='views'?p.views:p.likes===null||p.comments===null?null:p.likes+p.comments;
 const usable=settled.filter(p=>value(p)!==null),fmt=(p:MeasuredPost)=>p.format.trim().toLowerCase();
 const recent=[...usable].sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)).slice(0,BASELINE_WINDOW).map(p=>value(p)!);
 let excludedFewPeers=0;const posts:StandoutPost[]=[];
 for(const p of usable){
  const t=Date.parse(p.publishedAt);
  const peers=usable.filter(q=>q!==p&&fmt(q)===fmt(p)).sort((a,b)=>Math.abs(Date.parse(a.publishedAt)-t)-Math.abs(Date.parse(b.publishedAt)-t)).slice(0,BASELINE_WINDOW);
  const base=peers.length>=MIN_BASELINE_POSTS?median(peers.map(q=>value(q)!)):null;
  if(base===null||base<=0){excludedFewPeers++;continue;}
  const multiple=r2(value(p)!/base);
  posts.push({id:p.id,url:p.url,format:p.format,publishedAt:p.publishedAt,value:value(p)!,baseline:r2(base),multiple,comparedWith:peers.length,
   band:multiple>=STANDOUT_BIG?'big':multiple>=STANDOUT_UP?'up':multiple<=STANDOUT_DOWN?'down':'normal'});
 }
 posts.sort((a,b)=>b.multiple-a.multiple||Date.parse(b.publishedAt)-Date.parse(a.publishedAt));
 const metricLabel=metric==='views'?'조회수':'좋아요+댓글';
 return {metric,metricLabel,usual:median(recent),posts,top:posts.filter(p=>p.multiple>=STANDOUT_UP).slice(0,5),excludedFresh,excludedFewPeers,
  method:`배수 = 게시물 ${metricLabel} ÷ 같은 형식에서 날짜가 가까운 다른 게시물 최대 ${BASELINE_WINDOW}개의 중앙값. ${STANDOUT_BIG}배 이상 크게 잘 됨, ${STANDOUT_UP}배 이상 평소보다 잘 됨, ${STANDOUT_DOWN}배 이하 평소보다 낮음. 올린 지 ${FRESH_HOURS}시간 안 된 게시물과 비교 게시물이 ${MIN_BASELINE_POSTS}개 미만인 게시물은 뺍니다.${metric==='engagement'?' 조회수가 있는 게시물이 5개 미만이라 좋아요+댓글로 계산했습니다.':''} 관측 시점 누적값이며 원인을 판정하지 않습니다.`};
}
