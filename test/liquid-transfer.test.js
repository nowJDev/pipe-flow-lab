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
