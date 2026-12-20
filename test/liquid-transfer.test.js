// 두 용기와 계측의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {experiment} from '../src/simulation/liquid/engine.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
import {measure,totals,drain} from '../src/simulation/liquid/inventory.js';
test('입구 왕복, 직접 도착, 배수와 수지',()=>{
 const s=experiment({capacity:5,d:.005,fill:.125,cups:[vessel('glass'),vessel('glass',.13)]});
 assert.equal(totals(s).a,s.unit);
 s.time=.01;s.y[0]=.06;measure(s);
 s.time=.02;s.x[0]=.13;s.y[0]=.04;measure(s);
 assert.equal(totals(s).transfer,s.unit);
 assert.equal(totals(s).outA,s.unit/.02);
 s.time=.03;s.y[0]=.065;measure(s);
 s.x[0]=-.1;s.y[0]=.003;measure(s);drain(s);
 assert.equal(totals(s).drained,s.unit);assert.equal(totals(s).error,0);
 assert.equal(totals(s).leaks,0);
});
import {path,advance} from '../src/simulation/liquid/motion.js';
test('자동 따르기 뒤 제자리로 돌아와 양방향 전달이 가능하다',()=>{
 const s=experiment({capacity:20,d:.005,fill:0,cups:[vessel('glass',-.08),vessel('beaker',.08)]});
 const start=structuredClone(s.cups);
 for(const id of [0,1]){
  path(s,id,true);
  for(let j=0;j<4000&&s.action;j++){
   advance(s,.002);s.time+=.002;
   assert.equal(s.obstacle,false);
  }
  assert.ok(!s.action);
  for(const k of ['x','y','z','a'])assert.ok(Math.abs(s.cups[id][k]-start[id][k])<1e-8);
 }
});
import {prepare,cpuStep} from '../src/simulation/liquid/engine.js';
test('컵 안에서 생긴 물을 입구 유입으로 집계하지 않는다',()=>{
 const s=experiment({capacity:40,d:.005,fill:0,cups:[vessel('glass',-.08),vessel('tall',.08)],height:.06,nozzle:.08,rate:50});
 s.pour=true;
 for(let j=0;j<10;j++){cpuStep(s,prepare(s));measure(s);}
 assert.ok(totals(s).b>0);assert.equal(totals(s).inB,0);
});
test('머그 손잡이와 유리컵 몸체의 교차를 막는다',()=>{
 const s=experiment({capacity:1,d:.005,fill:0,cups:[vessel('glass',-.08),vessel('mug',.08)]});
 s.targets[1].x=.01;
 for(let j=0;j<100;j++)advance(s,.004);
 assert.ok(s.cups[1].x>.03);
});

import {crossings,flows} from '../src/simulation/liquid/ports.js';
test('중복 단면을 두 번 세지 않고 부호 있는 순유량을 계산한다',()=>{
  const face={id:'vent',center:[0,0,0],normal:[0,1,0],radius:5};
  assert.equal(crossings([face,face],[0,-1,0],[0,1,0]).length,1);
  assert.equal(crossings([face],[6,-1,0],[6,1,0]).length,0);
  const inv={flux:{vent:{positive:2,negative:1,first:.01,window:[[.01,1],[.2,-1]]}}};
  const f=flows(inv,.3,1).vent;
  assert.equal(f.net,-4);
  assert.equal(f.netMl,1);
});

import {transferMatrix} from '../scripts/check-liquid-gallery.mjs';
test('전수 분류에서 실제로 실행되지 않은 쌍을 통과로 세지 않는다',()=>{
  let runs=0;
  const report=transferMatrix({limit:2,simulate:()=>({passed:++runs===1})});
  assert.equal(report.rows.length,784);
  assert.equal(report.counts.passed,1);
  assert.equal(report.counts.failed,1);
  assert.ok(report.counts.untested&&report.counts.unavailable&&report.counts.rejected);
});

import * as planner from '../src/simulation/liquid/transfer.js';
test('자동 후보를 평가하다 수동 입력이 오면 본계산에 적용하지 않는다',async()=>{
 const s=experiment({capacity:8,d:.005,fill:1,cups:[vessel('glass',-.08),vessel('glass',.08)],mode:'realtime',model:'pbf'});
 const start=structuredClone(s.cups);
 const result=await planner.search(s,{onBatch:()=>s.lastSeq++,batch:1});
 assert.equal(result.reason,'cancelled');
 assert.deepEqual(s.cups,start);assert.equal(s.time,0);assert.equal(s.n,8);
});
test('미수렴과 충돌은 후보에서 제외하고 B 잔량과 받침 손실을 우선한다',()=>{
 const rows=[{id:0,receivedMl:1,passed:false},{id:1,receivedMl:.7,trayMl:.2,passed:true},
   {id:2,receivedMl:.7,trayMl:.1,passed:true}];
 assert.equal(planner.best(rows).id,2);
});

test('전량 전달 뒤 복귀 실패와 낮은 수율을 모두 분모에 남긴다',()=>{
 let n=0;
 const r=transferMatrix({limit:2,mm:4,fill:1,simulate:()=>({initialMl:1.024,
   receivedMl:++n===1?.192:1.024,passed:n===1,reason:n===2?'미수렴':null})});
 assert.equal(r.rows[0].eta,.1875);assert.equal(r.rows[1].eta,1);
 assert.equal(r.rows[1].status,'failed');assert.equal(r.efficiency.min,.1875);
 assert.equal(r.targetMet,null);
});

import {homes} from '../src/simulation/liquid/controls.js';
test('바나나 컵은 정지한 유리컵에 경로 보정 없이 전량을 전달한다',()=>{
 const s=experiment({capacity:16,d:.005,fill:1,cups:homes(['banana','glass']),mode:'realtime',model:'pbf'});
 const row=planner.trial(s);
 assert.ok(row.returned&&row.passed);
 assert.equal(row.receivedMl,row.initialMl);
});
test('바나나의 4 cm 밖 낙하를 출구별 예측으로 이동 보정하고 복귀를 재검증한다',async()=>{
 const s=experiment({capacity:16,d:.005,fill:1,cups:homes(['banana','glass']),mode:'realtime',model:'pbf'});
 // 기본 경로는 이제 중앙에 도착한다. 받는 컵을 이동해 실제로 보정이 필요한 상황을 만든다.
 s.targets[1].x+=.075;
 const r=await planner.search(s);
 assert.equal(r.rows[0].receivedMl,0);
 assert.ok(r.rows[0].predictions.length>0);
 assert.ok(r.rows[0].predictions.every(p=>Math.abs(p.hit.offset[0])>.04));
 assert.ok(r.verified?.passed&&r.verified.returned&&r.verified.receivedMl>0);
 assert.equal(s.time,0);
});

import * as gallery from '../scripts/check-liquid-gallery.mjs';
test('이송 기준 통과와 연속 충돌 미해결·관통 판정을 분리한다',()=>{
 const data=gallery.assessAudit({passed:true},{target:2,checked:1,unresolved:1,penetrations:0});
 assert.equal(data.passed,true);assert.equal(data.continuous.passed,null);
 assert.equal(gallery.assessAudit({passed:true},{target:1,checked:1,unresolved:0,penetrations:1}).continuous.passed,false);
 assert.equal(gallery.assessAudit({passed:true},{target:1,checked:1,unresolved:0,penetrations:0}).continuous.passed,true);
});

test('낙하 비용은 두 수평 편차를 합산하며 잘못된 GPU 값과 취소된 작업을 채택하지 않는다',async()=>{
 const target=vessel('glass',0,.1),s={g:10,d:.005,cups:[vessel('glass',-.1),target],time:0};
 const result=planner.flightCost(target,[.03,target.y+target.H+.05,.04],[0,0,0],s.g,s.d/2);
 assert.ok(Math.abs(result.time-.1)<1e-10&&Math.abs(result.cost-.0025)<1e-10);
 assert.equal(planner.flightCost(target,[0,0,0],[0,0,0],s.g,s.d/2),null);
 assert.equal(planner.agreeFlights([result],[{...result,cost:.02}]),false);
 assert.equal(planner.agreeFlights([null],[null]),true);
 const abort=new AbortController();abort.abort();
 assert.equal((await planner.evaluatePlans(s,{signal:abort.signal})).reason,'cancelled');
 assert.ok((await planner.evaluatePlans(s)).plans.length>1);
});
