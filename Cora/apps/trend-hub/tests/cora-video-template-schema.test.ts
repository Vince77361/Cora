import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateVideoTemplate,templateSummary,photoShortfall,fillVideoTemplate,type VideoTemplate} from '../lib/cora/video/video-template';
import {STARTER_TEMPLATES} from '../lib/cora/video/starter-templates';

const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
const byId=(id:string)=>clone(STARTER_TEMPLATES.find(t=>t.id===id)!);

test('the four first-round templates pass the schema (D91, D54)',()=>{
 assert.deepEqual(STARTER_TEMPLATES.map(t=>t.id),['tutorial-carousel','quote-carousel','photo-slideshow','narrated-scenes']);
 for(const t of STARTER_TEMPLATES)assert.deepEqual(validateVideoTemplate(clone(t)),t);
});

test('a template missing required parts is rejected',()=>{
 for(const key of ['id','name','kind','ratio','fields','repeatGroups','scenes','captionStyle','voice','transition']){
  const t=byId('tutorial-carousel') as unknown as Record<string,unknown>;delete t[key];
  assert.throws(()=>validateVideoTemplate(t),Error,'missing '+key);
 }
});

test('a field without a type or label, or with a duplicate key, is rejected',()=>{
 const noType=byId('quote-carousel');delete (noType.fields[0] as Partial<typeof noType.fields[0]>).type;assert.throws(()=>validateVideoTemplate(noType),/필드/);
 const noLabel=byId('quote-carousel');(noLabel.fields[0] as {label:string}).label='';assert.throws(()=>validateVideoTemplate(noLabel),/필드/);
 const dup=byId('quote-carousel');dup.fields.push(clone(dup.fields[0]));assert.throws(()=>validateVideoTemplate(dup),/중복/);
});

test('scenes may only point at defined fields and groups',()=>{
 const t=byId('tutorial-carousel');t.scenes[0].headline='{{noSuchField}}';
 assert.throws(()=>validateVideoTemplate(t),/noSuchField/);
 const g=byId('tutorial-carousel');g.scenes[1].repeat='noSuchGroup';
 assert.throws(()=>validateVideoTemplate(g),/noSuchGroup/);
});

test('voice-timed scenes require a voice template and repeat limits are checked',()=>{
 const t=byId('photo-slideshow');t.scenes[0].seconds='voice';
 assert.throws(()=>validateVideoTemplate(t),/음성/);
 const r=byId('tutorial-carousel');r.repeatGroups[0].min=5;r.repeatGroups[0].max=3;
 assert.throws(()=>validateVideoTemplate(r),/반복/);
});

test('template card summary counts seconds, scenes, photos and texts at the default repeat (D115)',()=>{
 const s=templateSummary(byId('photo-slideshow'));
 assert.equal(s.scenes,s.photos+0,'one photo per slideshow scene');
 assert(s.seconds>0&&s.texts>0);
 const n=templateSummary(byId('narrated-scenes'));
 assert.equal(n.voice,true);
});

test('a template needing more photos than the brand library has reports the shortfall',()=>{
 const t=byId('photo-slideshow'),need=templateSummary(t).photos;
 assert.equal(photoShortfall(t,need),0);
 assert.equal(photoShortfall(t,need-2),2);
});

test('filling a template turns field values and repeat items into scenes with no placeholder left',()=>{
 const t=byId('tutorial-carousel');
 const scenes=fillVideoTemplate(t,{title:'평일 점심 5분 픽업',brand:'샘플카페 하루',cta:'DM으로 예약하세요',accent:'#205b4a'},{steps:[{heading:'주문',description:'DM으로 메뉴를 고릅니다'},{heading:'픽업',description:'도착 시간에 맞춰 준비합니다'}]});
 assert.equal(scenes.length,4,'cover + 2 steps + CTA');
 assert.equal(scenes[0].headline,'평일 점심 5분 픽업');
 assert.equal(scenes[1].headline,'주문');assert.equal(scenes[2].body,'도착 시간에 맞춰 준비합니다');
 assert(scenes.every(s=>!/\{\{/.test(JSON.stringify(s))));
 assert.throws(()=>fillVideoTemplate(t,{title:'',brand:'x',cta:'y',accent:'#205b4a'},{steps:[{heading:'a',description:'b'}]}),/title/);
 assert.throws(()=>fillVideoTemplate(t,{title:'a',brand:'x',cta:'y',accent:'#205b4a'},{steps:[]}),/steps/);
});
