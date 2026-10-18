// 매거진 카드: 첫 장은 꽉 찬 표지, 나머지는 검은 본문 카드. 줄은 띄어쓰기에서만 나눈다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {artwork} from '../lib/cora/artwork';
import {validateDesign} from '../lib/cora/library';

const draft=(slides:{headline:string;body:string;image?:string}[]):any=>({brief:{brand:'Cafe Haru',accent:'#205b4a'},design:{ratio:'4:5',template:'magazine',font:'sans',textScale:1},slides});

test('매거진 표지는 브랜드 글자와 라벨을 그리고, 본문 카드는 검은 바탕에 쪽 번호를 단다',()=>{
 const d=draft([{headline:'평일 점심',body:'원두 이야기'},{headline:'산미 대신 고소함',body:'중배전'}]);
 const cover=artwork(d.slides[0],d,0).svg,body=artwork(d.slides[1],d,1).svg;
 assert.match(cover,/CAFE HARU/);assert.match(cover,/CARD NEWS/);assert.match(cover,/Pretendard/,'기본 고딕이면 프리텐다드로 그린다');
 assert.match(body,/fill="#0b0b0d"/);assert.match(body,/02 \/ 02/);
});

test('매거진 카드는 단어 중간에서 줄을 나누지 않고, 클릭 영역을 돌려준다',()=>{
 const text='12시부터 2시까지 라떼와 크루아상을 함께 주문하면 1,500원을 덜어 드려요.';
 const d=draft([{headline:'표지',body:''},{headline:'점심시간 한정 세트',body:text}]);
 const a=artwork(d.slides[1],d,1);
 const rows=[...a.svg.matchAll(/fill="#a9a9b2"[^>]*>([^<]*)</g)].map(m=>m[1]);
 assert(rows.length>1);assert.equal(rows.join(' '),text);
 assert(a.regions.headline.h>0&&a.regions.body.y>a.regions.headline.y);assert.equal(a.overflow,false);
});

test('매거진 서식은 기본 서식 목록에 있고 저장 검사를 통과한다',()=>{
 assert.equal(validateDesign({ratio:'4:5',template:'magazine',font:'sans',textScale:1}).template,'magazine');
});
