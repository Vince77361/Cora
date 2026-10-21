// 계정 진단 1·3단계: 도달 대비 저장·공유율, '평소 대비 몇 배'(같은 형식·가까운 게시물 20개 중앙값, 48시간 제외, 비교 5개 미만 제외).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateSnapshot,type AccountSnapshot} from '@/lib/cora/strategy-model';
import {reachRates,standoutPosts} from '@/lib/cora/diagnosis-signals';
import {diagnosisBundle} from '@/lib/cora/diagnosis-model';

const day=86400_000,observed=new Date(Date.now()-3600_000).toISOString();
type P={views?:number|null;likes?:number;comments?:number;saves?:number|null;shares?:number|null;reach?:number|null;format?:string;ago:number};
function snap(posts:P[],source:AccountSnapshot['source']='owner_export'){
 return validateSnapshot({platform:'instagram',handle:'eats',accountType:'creator',source,observedAt:observed,periodStart:new Date(Date.parse(observed)-150*day).toISOString(),periodEnd:observed,timezone:'Asia/Seoul',theme:'먹방',followers:8200,
  posts:posts.map((p,i)=>({id:`p${i}`,url:`https://www.instagram.com/reel/p${i}/`,publishedAt:new Date(Date.parse(observed)-p.ago*day).toISOString(),format:p.format??'reel',
   likes:p.likes??100,comments:p.comments??10,views:p.views===undefined?null:p.views,saves:source==='public_observation'?null:p.saves===undefined?null:p.saves,shares:p.shares===undefined?null:p.shares,reach:source==='public_observation'?null:p.reach===undefined?null:p.reach}))});
}

test('도달 대비 저장률·공유율은 도달이 있는 게시물만 합으로 계산',()=>{
 const r=reachRates(snap([{ago:5,saves:10,shares:5,reach:1000},{ago:6,saves:30,shares:null,reach:1000},{ago:7,saves:5,shares:5,reach:0},{ago:8,saves:null,shares:null,reach:null}]));
 assert.equal(r.save.value,2);assert.equal(r.save.measuredCount,2);assert.equal(r.save.totalCount,4);
 assert.equal(r.share.value,.5);assert.equal(r.saveShare.value,1.5);
 assert.equal(reachRates(snap([{ago:3}],'public_observation')).restricted,true);
});

test('평소 대비 배수: 같은 형식 가까운 게시물 중앙값, 3배 크게 잘 됨, 48시간 안 된 게시물 제외',()=>{
 const posts:P[]=[1,2,3,4,5,6,7].map(n=>({ago:2+n,views:1000}));
 posts.push({ago:5.5,views:12000},{ago:.5,views:90000},{ago:4.5,views:700},{ago:6.5,views:500,format:'carousel'});
 const s=standoutPosts(snap(posts));
 assert.equal(s.metric,'views');assert.equal(s.excludedFresh,1);
 const top=s.top[0];assert.equal(top.id,'p7');assert.equal(top.multiple,12);assert.equal(top.band,'big');assert.equal(top.baseline,1000);
 assert.equal(s.posts.find(p=>p.id==='p9')!.band,'down');
 // 캐러셀은 같은 형식 비교 게시물이 없어 빠진다.
 assert.ok(!s.posts.some(p=>p.id==='p10'));assert.ok(s.excludedFewPeers>=1);
 assert.equal(s.usual,1000);assert.ok(!s.top.some(p=>p.band==='down'||p.band==='normal'));
});

test('조회수가 5개 미만이면 좋아요+댓글로, 비교 게시물 5개 미만이면 계산하지 않는다',()=>{
 const few=standoutPosts(snap([1,2,3,4].map(n=>({ago:2+n,views:1000}))));
 assert.equal(few.metric,'engagement');assert.equal(few.posts.length,0);assert.equal(few.top.length,0);
 const eng=standoutPosts(snap([...[1,2,3,4,5].map(n=>({ago:2+n,likes:100,comments:0})),{ago:9,likes:400,comments:20}]));
 assert.equal(eng.metric,'engagement');assert.equal(eng.top[0].id,'p5');assert.equal(eng.top[0].multiple,4.2);
});

test('진단 묶음에 들어가 선택 형식 범위를 따른다',()=>{
 const s=snap([...[1,2,3,4,5,6].map(n=>({ago:2+n,views:1000,saves:20,reach:1000})),{ago:9,views:5000,saves:50,reach:1000}]);
 const b=diagnosisBundle(s,[],'reel');
 assert.equal(b.signals.rates.save.value,2.43);assert.equal(b.signals.standouts.top[0].multiple,5);
});
