import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateDraft,outline,sampleBrief,ideasFor,CARD_RATIOS,cardHeight,CARD_FONTS,CARD_TEXT_LIMITS,type Draft,type Layer} from '../lib/cora/model';
import {artwork} from '../lib/cora/artwork';
import {groupLayers,ungroupLayers,moveLayerBy,reorderLayer,addLayer,applyCardFont} from '../lib/cora/editor/layers';
import {generateCards} from '../lib/cora/content-generation';
import {templateMatches} from '../lib/cora/template-search';

const base=():Draft=>validateDraft(outline({...sampleBrief,material:'첫 문단입니다.\n둘째 문단입니다.\n셋째 문단입니다.'},ideasFor(sampleBrief)[0]));
const text=(over:Partial<Layer>={}):Layer=>({id:'t1',type:'text',x:100,y:300,w:800,h:200,z:0,text:'평일 점심 4,500원',fontSize:56,color:'#193b32',weight:700,align:'left',...over});

test('five card ratios with their canvas heights; new ratios save and render (F017)',()=>{
 assert.deepEqual(Object.keys(CARD_RATIOS),['4:5','1:1','9:16','3:4','16:9']);
 assert.equal(cardHeight('3:4'),1440);assert.equal(cardHeight('16:9'),608);
 for(const ratio of Object.keys(CARD_RATIOS)){
  const d=validateDraft({...base(),design:{ratio,template:'editorial',font:'sans',textScale:1}});
  assert.match(artwork(d.slides[1],d,1).svg,new RegExp(`height="${cardHeight(ratio as keyof typeof CARD_RATIOS)}"`));
 }
 assert.throws(()=>validateDraft({...base(),design:{ratio:'2:1',template:'editorial',font:'sans',textScale:1}}),/디자인/);
});

test('cards can be written in English; generation is told the language (F017)',async()=>{
 const d=validateDraft({...base(),design:{ratio:'4:5',template:'editorial',font:'sans',textScale:1,lang:'en'}});
 assert.equal(d.design!.lang,'en');
 let prompt='';await generateCards(d,'',undefined,'',async p=>{prompt=p;return JSON.stringify({slides:d.slides.map(()=>({headline:'Title',body:'Body'})),caption:'Caption'});}).catch(()=>{});
 assert.match(prompt,/English|영어/);
 assert.throws(()=>validateDraft({...base(),design:{ratio:'4:5',template:'editorial',font:'sans',textScale:1,lang:'fr'}}),/디자인/);
});

test('only the bundled Korean fonts (plus the old sans/serif) are accepted, and the SVG names them (D04, F030)',()=>{
 assert.deepEqual(CARD_FONTS.map(f=>f.id),['sans','serif','pretendard','noto-sans-kr']);
 const d=validateDraft({...base(),design:{ratio:'4:5',template:'editorial',font:'pretendard',textScale:1}});
 assert.match(artwork(d.slides[0],d,0).svg,/font-family="Pretendard,/);
 assert.throws(()=>validateDraft({...base(),design:{ratio:'4:5',template:'editorial',font:'comic-sans',textScale:1}}),/디자인/);
});

test('font applies to this card only or to every card (D120)',()=>{
 const one=applyCardFont(base(),'noto-sans-kr',{card:1});
 assert.equal(one.slides[1].style?.font,'noto-sans-kr');assert.equal(one.slides[0].style?.font,undefined);
 assert.match(artwork(one.slides[1],one,1).svg,/font-family="Noto Sans KR,/);
 const all=applyCardFont(one,'pretendard',{all:true});
 assert.equal(all.design!.font,'pretendard');assert(all.slides.every(s=>s.style?.font===undefined));
 assert.deepEqual(validateDraft(all),all);
});

test('text elements keep their own font, spacing, line height, emphasis, italic and underline (F030–F032)',()=>{
 const d=base();d.slides[1].layers=[text({font:'noto-sans-kr',letterSpacing:2,lineHeight:1.6,emphasis:'4,500원',emphasisColor:'#d24b2a',italic:true,underline:true})];
 const v=validateDraft(d);assert.deepEqual(v.slides[1].layers![0],d.slides[1].layers[0]);
 const svg=artwork(v.slides[1],v,1).svg;
 assert.match(svg,/data-layer-id="t1"[^>]*font-family="Noto Sans KR,/);
 assert.match(svg,/letter-spacing="2"/);assert.match(svg,/font-style="italic"/);assert.match(svg,/text-decoration="underline"/);
 assert.match(svg,/<tspan fill="#d24b2a"[^>]*>4,500원<\/tspan>/);
 for(const bad of [{letterSpacing:99},{lineHeight:9},{emphasisColor:'red'},{font:'arial'}]){
  const x=base();x.slides[1].layers=[text(bad as Partial<Layer>)];assert.throws(()=>validateDraft(x),Error,JSON.stringify(bad));
 }
});

test('shapes can be rectangles, ellipses or lines (F028)',()=>{
 let s=base().slides[1];s=addLayer(s,'shape',{shape:'ellipse'});s=addLayer(s,'shape',{shape:'line'});
 const d={...base()};d.slides[1]=s;const svg=artwork(s,validateDraft(d),1).svg;
 assert.match(svg,/<ellipse /);assert.match(svg,/<line /);
});

test('layers can be grouped, moved together, ungrouped and reordered by dragging (F029)',()=>{
 let s=base().slides[1];s=addLayer(s,'text');s=addLayer(s,'shape');s=addLayer(s,'text');
 const [a,b,c]=s.layers!.map(l=>l.id);
 s=groupLayers(s,[a,b]);const g=s.layers!.find(l=>l.id===a)!.groupId;assert(g);assert.equal(s.layers!.find(l=>l.id===b)!.groupId,g);
 const before=s.layers!.map(l=>[l.x,l.y]);s=moveLayerBy(s,a,30,-10);
 assert.deepEqual(s.layers!.map(l=>[l.x,l.y]),before.map(([x,y],i)=>i<2?[x+30,y-10]:[x,y]),'the whole group moves, others stay');
 s=ungroupLayers(s,a);assert(s.layers!.every(l=>l.groupId===undefined));
 s=reorderLayer(s,c,0);assert.equal([...s.layers!].sort((p,q)=>p.z-q.z)[0].id,c,'dragged to the back');
 assert.throws(()=>groupLayers(s,[a]),/두 개 이상/);
});

test('the card SVG marks where the title and body are, so clicking them can focus the inputs (D63)',()=>{
 const d=base(),a=artwork(d.slides[1],d,1);
 assert(a.regions.headline.h>0&&a.regions.body.h>0);assert(a.regions.body.y>a.regions.headline.y);
});

test('card text limits warn at 30 and 150 characters (D64, D119)',()=>{
 assert.deepEqual(CARD_TEXT_LIMITS,{headline:30,body:150,caption:2200});
});

test('a set card count merges the material into that many cards without dropping any text (F020)',()=>{
 const brief={...sampleBrief,material:'하나. 둘. 셋. 넷. 다섯. 여섯.'};
 const auto=outline(brief,ideasFor(brief)[0]);assert.equal(auto.slides.length,8);
 const four=outline(brief,ideasFor(brief)[0],{cards:4});assert.equal(four.slides.length,4);
 assert.equal(four.slides.slice(1,-1).map(s=>s.body).join(' ').replace(/\s+/g,''),'하나.둘.셋.넷.다섯.여섯.');
 assert.throws(()=>outline(brief,ideasFor(brief)[0],{cards:13}),/2~12/);
});

test('templates are found by name, ratio, design or font words (F021)',()=>{
 const t={name:'카페 메뉴 소개',design:{ratio:'4:5',template:'bold' as const,font:'pretendard'}};
 assert.equal(templateMatches(t,''),true);assert.equal(templateMatches(t,'카페 4:5'),true);assert.equal(templateMatches(t,'볼드 프리텐다드'),true);
 assert.equal(templateMatches(t,'명조'),false);
});
