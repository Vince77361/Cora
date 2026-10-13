import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CoraStore} from '../lib/cora/store';
import {strategyAction,strategyState,strategyModule} from '../lib/cora/strategy';
import {emptyStrategy,blankAnswers} from '../lib/cora/strategy-model';
import {chooseUndecidedKpi,undecidedKpiAnswer} from '../lib/cora/kpi-answer';
import {validateStrategyRecovery} from '../lib/cora/strategy-recovery-model';
const brand={name:'합성 KPI',audience:'실무자',goal:'직접 확인',voice:'간결',visualRules:'여백',pillars:'확인된 자료',avoid:'성장 보장',accent:'#205b4a'};
const input=()=>({...emptyStrategy(),answers:{...Object.fromEntries(Object.keys(blankAnswers).map(k=>[k,'사람이 작성한 '+k])) as typeof blankAnswers,kpi:''},knowledge:[{id:'facts',title:'합성 확인 자료',text:'이 합성 자료는 콘텐츠 검수를 위해 사람이 작성했습니다.',url:'',enabled:true}]});
test('explicit undecided choice changes only empty KPI; no metric inference or input mutation',()=>{
 const d=input(),before=JSON.stringify(d),v=chooseUndecidedKpi(d);
 assert.equal(v.answers.kpi,undecidedKpiAnswer);assert.equal(JSON.stringify(d),before);
 assert.deepEqual({...v,answers:{...v.answers,kpi:''}},d);
 assert.throws(()=>chooseUndecidedKpi({...d,answers:{...d.answers,kpi:'댓글의 질문'}}),/직접 비운/);
 assert.throws(()=>chooseUndecidedKpi(v),/직접 비운/);
});
test('empty KPI still cannot confirm; selected undecided answer saves and freezes exactly without synthetic targets',()=>{
 const s=new CoraStore(':memory:');try{
 const u=s.signup('owner@kpi.test','synthetic-password'),c=s.clients.save(u.id,brand);strategyModule(s);
 strategyAction(s,u.id,c.id,{action:'save',version:0,draft:input()});
 assert.throws(()=>strategyAction(s,u.id,c.id,{action:'confirm',version:1,brandVersion:c.version}),/여섯/);
 assert.equal(strategyState(s,u.id,c.id).briefs.length,0);
 strategyAction(s,u.id,c.id,{action:'save',version:1,draft:chooseUndecidedKpi(input())});
 const b=strategyAction(s,u.id,c.id,{action:'confirm',version:2,brandVersion:c.version}).brief!;
 assert.equal(b.answers.kpi,undecidedKpiAnswer);assert.equal(strategyState(s,u.id,c.id).profile.draft.answers.kpi,undecidedKpiAnswer);
 assert.deepEqual(Object.keys(b.answers).sort(),Object.keys(blankAnswers).sort());
 }finally{s.close();}
});
test('later human KPI edit requires reconfirmation and preserves prior immutable brief; stale save is rejected',()=>{
 const s=new CoraStore(':memory:');try{
 const u=s.signup('owner@kpi-history.test','synthetic-password'),c=s.clients.save(u.id,brand);strategyModule(s);
 const d=chooseUndecidedKpi(input());strategyAction(s,u.id,c.id,{action:'save',version:0,draft:d});
 const old=strategyAction(s,u.id,c.id,{action:'confirm',version:1,brandVersion:c.version}).brief!,raw=JSON.stringify(old);
 strategyAction(s,u.id,c.id,{action:'save',version:1,draft:{...d,answers:{...d.answers,kpi:'다음 게시물의 질문 댓글을 사람이 확인'}}});
 assert.equal(JSON.stringify(strategyState(s,u.id,c.id).briefs[0]),raw);
 assert.throws(()=>strategyAction(s,u.id,c.id,{action:'save',version:1,draft:d}),/CONFLICT/);
 const next=strategyAction(s,u.id,c.id,{action:'confirm',version:2,brandVersion:c.version}).brief!;
 assert.equal(next.answers.kpi,'다음 게시물의 질문 댓글을 사람이 확인');
 assert.equal(JSON.stringify(strategyState(s,u.id,c.id).briefs.find(b=>b.id===old.id)),raw);
 }finally{s.close();}
});
test('recovery and JSON reopening retain the explicit answer, and empty input remains empty',()=>{
 const recovery=(draft:ReturnType<typeof input>)=>({version:0,draft,proposal:null,expectedProposal:null,material:{title:'',text:'',url:''},snapshotText:'',updatedAt:'2026-10-13T00:00:00Z'});
 assert.equal(validateStrategyRecovery(recovery(input())).draft.answers.kpi,'');
 assert.equal(validateStrategyRecovery(JSON.parse(JSON.stringify(recovery(chooseUndecidedKpi(input()))))).draft.answers.kpi,undecidedKpiAnswer);
});
test('only current KPI question offers explicit action; existing text is protected and action performs no request',()=>{
 const source=readFileSync('components/cora/strategy-workspace.tsx','utf8');
 const a=source.indexOf("{q.key==='kpi'&&"),b=source.indexOf('<div className="row"><button className="primary" disabled={busy||!owner||!answer.trim()}',a);
 const ui=source.slice(a,b);
 assert.ok(a>0&&b>a);assert.match(ui,/disabled={!owner\|\|busy\|\|!!answer\.trim\(\)\|\|!!draft\.answers\.kpi\.trim\(\)}/);
 assert.match(ui,/chooseUndecidedKpi\(draft\);setAnswer\(next\.answers\.kpi\);update\(next\);/);
 assert.doesNotMatch(ui,/request\(|save\(|confirm\(|propose/);
});
