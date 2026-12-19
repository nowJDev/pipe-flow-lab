// 액체 유동 23단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment} from '../src/simulation/liquid/engine.js';
import {emit} from '../src/simulation/liquid/emitter.js';
test('연속 급수는 개수와 단면 경계, 간격이 바뀌어도 체적을 지킨다',()=>{
 for(const [d,count,rest] of [[.005,200,0],[.004,4687,.032]]){
 const s=experiment({d,capacity:5000,cups:[],nozzle:0,height:.17,rate:50,fill:0});s.pour=true;
 const steps=d===.005?500:6000;
 for(let i=0;i<steps;i++){
   for(let j=Math.max(0,s.n-20);j<s.n;j++)s.y[j]-=.00035;
   emit(s,.001);
 }
 assert.equal(s.created,count);assert.ok(Math.abs(s.remainder-rest)<1e-7);
 for(let i=0;i<s.n;i++)assert.ok(Math.hypot(s.x[i],s.z[i])<=.008-d/2+1e-8);
 assert.equal(new Set(s.id.slice(0,s.n)).size,s.n);
 }
});
test('유량 변경과 막힘, 재개, 5 mm 입자 한도에서 요청량을 보존한다',()=>{
 const s=experiment({d:.005,capacity:2000,cups:[],nozzle:0,height:.17,rate:0,fill:0});
 s.pour=true;emit(s,1);assert.equal(s.created,0);
 for(const [dt,rate] of [[.001,5],[.002,50],[.004,100],[.2,50]]){
   s.rate=rate;emit(s,dt);
 }
 assert.equal(s.block,'노즐 막힘');
 s.y.fill(.02);s.pour=true;emit(s,.005);assert.equal(s.pour,true);
 s.n=s.capacity;s.pour=true;emit(s,.004);
 assert.equal(s.block,'입자 한도 도달');
 assert.ok(Math.abs(s.requestedMl-s.created*s.unit-s.remainder-s.unsent)<1e-7);
});
test('기존 0 또는 100 mL에서 총 입자 한도 250 mL를 넘기지 않는다',()=>{
 for(const initial of [0,800]){
   const s=experiment({d:.005,capacity:2000,cups:[],nozzle:0,height:.17,rate:50,fill:0});
   s.n=s.initial=initial;s.pour=true;
   while(s.pour){s.y.fill(0);emit(s,.0025);}
   assert.equal(s.created,2000-initial);
   assert.equal(s.block,'입자 한도 도달');
 }
});
