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
